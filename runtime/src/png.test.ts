import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { crc32, deflateRawSync, deflateSync, constants as Z } from 'node:zlib';
import { base64OfBytes, bytesOfBase64 } from './base64.ts';
import { cleanPng, decodePng, decodingPng, PICTURE_LIMITS, PngError, pngSize } from './png.ts';
import { encodePng } from './png-write.ts';

const folder = new URL('../../tests/fixtures/pictures/', import.meta.url);

// -- a writer of PNG files for the tests: every kind, any filter, interlaced or not, packed by Node's zlib ------------------------------------

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: ArrayLike<number>): number[] => {
  const body = [...new TextEncoder().encode(type), ...Array.from(data)];
  return [...u32(data.length), ...body, ...u32(crc32(Uint8Array.from(body)))];
};
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PASSES = [
  { x: 0, y: 0, dx: 8, dy: 8 },
  { x: 4, y: 0, dx: 8, dy: 8 },
  { x: 0, y: 4, dx: 4, dy: 8 },
  { x: 2, y: 0, dx: 4, dy: 4 },
  { x: 0, y: 2, dx: 2, dy: 4 },
  { x: 1, y: 0, dx: 2, dy: 2 },
  { x: 0, y: 1, dx: 1, dy: 2 },
];

interface Spec {
  width: number;
  height: number;
  depth: number;
  colour: number;
  /** The value of one sample, 0 to 2^depth - 1. */
  sample(x: number, y: number, channel: number): number;
  interlaced?: boolean;
  /** The filter of a line. */
  filter?(row: number): number;
  before?: number[][];
  after?: number[][];
  pack?(raw: Uint8Array): Uint8Array;
  /** Splits the packed data over several chunks of this size. */
  pieces?: number;
}

function lines(spec: Spec, pass: { x: number; y: number; dx: number; dy: number }): number[] {
  const { width, height, depth, colour } = spec;
  const channels = CHANNELS[colour] as number;
  const bpp = Math.max(1, (depth * channels) >> 3);
  const out: number[] = [];
  let above: number[] | undefined;
  for (let y = pass.y, row = 0; y < height; y += pass.dy, row++) {
    const bits: number[] = [];
    for (let x = pass.x; x < width; x += pass.dx)
      for (let c = 0; c < channels; c++) for (let b = depth - 1; b >= 0; b--) bits.push((spec.sample(x, y, c) >> b) & 1);
    if (bits.length === 0) return [];
    const line: number[] = [];
    for (let i = 0; i < bits.length; i += 8)
      line.push(
        Number.parseInt(
          bits
            .slice(i, i + 8)
            .join('')
            .padEnd(8, '0'),
          2,
        ),
      );
    const filter = spec.filter?.(row) ?? 0;
    out.push(filter);
    line.forEach((v, i) => {
      const left = i < bpp ? 0 : (line[i - bpp] as number);
      const up = above?.[i] ?? 0;
      const corner = i < bpp ? 0 : (above?.[i - bpp] ?? 0);
      const p = left + up - corner;
      const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      const guess = [0, left, up, Math.floor((left + up) / 2), paeth][filter] ?? 0;
      out.push((v - guess) & 255);
    });
    above = line;
  }
  return out;
}

function png(spec: Spec): Uint8Array {
  const raw = Uint8Array.from((spec.interlaced ? PASSES : [{ x: 0, y: 0, dx: 1, dy: 1 }]).flatMap((p) => lines(spec, p)));
  const packed = (spec.pack ?? ((r) => new Uint8Array(deflateSync(r))))(raw);
  const pieces: number[][] = [];
  const size = spec.pieces ?? packed.length;
  for (let i = 0; i < packed.length; i += size) pieces.push(chunk('IDAT', packed.subarray(i, i + size)));
  const header = [...u32(spec.width), ...u32(spec.height), spec.depth, spec.colour, 0, 0, spec.interlaced ? 1 : 0];
  return Uint8Array.from([
    ...SIGNATURE,
    ...chunk('IHDR', header),
    ...(spec.before ?? []).flat(),
    ...pieces.flat(),
    ...(spec.after ?? []).flat(),
    ...chunk('IEND', []),
  ]);
}

/** A number that looks random and is the same in every run. */
const noise = (x: number, y: number, c: number): number => (Math.imul(x * 73856093 + y * 19349663 + c * 83492791 + 12345, 2654435761) >>> 8) & 0xffff;
const pixel = (p: { width: number; data: ArrayLike<number> }, x: number, y: number): number[] =>
  [0, 1, 2, 3].map((c) => p.data[(y * p.width + x) * 4 + c] as number);

// -- the tests --------------------------------------------------------------------------------------------------------------------------------

test('pictures written by another program have the pixels that program sees', () => {
  const { pictures } = JSON.parse(readFileSync(new URL('sums.json', folder), 'utf8')) as {
    pictures: Record<string, { width: number; height: number; sum: number }>;
  };
  assert.ok(Object.keys(pictures).length >= 14);
  for (const [name, want] of Object.entries(pictures)) {
    const bytes = new Uint8Array(readFileSync(new URL(`${name}.png`, folder)));
    const got = decodePng(bytes);
    assert.deepEqual([got.width, got.height, crc32(got.data)], [want.width, want.height, want.sum], name);
    assert.deepEqual(pngSize(bytes), { width: want.width, height: want.height });
  }
});

test('every kind of PNG, with every filter, interlaced and not, in one piece and in many', () => {
  const palette = Array.from({ length: 256 * 3 }, (_, i) => noise(i, 1, 2) & 255);
  let seen = 0;
  for (const [colour, depths] of [
    [0, [1, 2, 4, 8, 16]],
    [2, [8, 16]],
    [3, [1, 2, 4, 8]],
    [4, [8, 16]],
    [6, [8, 16]],
  ] as [number, number[]][]) {
    for (const depth of depths) {
      for (const interlaced of [false, true]) {
        for (const [width, height] of [
          [1, 1],
          [3, 2],
          [9, 13],
          [33, 8],
        ] as [number, number][]) {
          const max = 2 ** depth - 1;
          const sample = (x: number, y: number, c: number): number => noise(x, y, c) & max;
          const file = png({
            width,
            height,
            depth,
            colour,
            sample,
            interlaced,
            filter: (row) => row % 5,
            pieces: 7,
            before: colour === 3 ? [chunk('PLTE', palette.slice(0, 3 * 2 ** depth))] : [],
          });
          const got = decodePng(file);
          const byte = (v: number): number => (depth === 16 ? v >> 8 : (v * 255) / max);
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const s = [0, 1, 2, 3].map((c) => sample(x, y, c)) as [number, number, number, number];
              const want =
                colour === 0
                  ? [byte(s[0]), byte(s[0]), byte(s[0]), 255]
                  : colour === 2
                    ? [byte(s[0]), byte(s[1]), byte(s[2]), 255]
                    : colour === 3
                      ? [...palette.slice(s[0] * 3, s[0] * 3 + 3), 255]
                      : colour === 4
                        ? [byte(s[0]), byte(s[0]), byte(s[0]), byte(s[1])]
                        : s.map(byte);
              assert.deepEqual(pixel(got, x, y), want, `kind ${colour}, ${depth} bits, interlaced ${interlaced}, ${width}x${height}, at ${x},${y}`);
            }
          }
          seen++;
        }
      }
    }
  }
  assert.equal(seen, 15 * 2 * 4);
});

test('a large picture is read in many small portions, which together are the picture', () => {
  const [width, height] = [600, 700];
  const data = new Uint8Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 255 : noise(i, 3, 4) & 255));
  const file = encodePng({ width, height, data });
  const work = decodingPng(file);
  let portions = 0;
  let r = work.next();
  for (; !r.done; r = work.next()) portions++;
  assert.ok(portions >= 10, `${portions} portions`);
  assert.deepEqual([r.value.width, r.value.height, Buffer.compare(r.value.data, data)], [width, height, 0]);
});

test('one colour, or some colours of the palette, can be transparent', () => {
  const at = (x: number): number => x;
  const grey = decodePng(png({ width: 4, height: 1, depth: 2, colour: 0, sample: at, before: [chunk('tRNS', [0, 2])] }));
  assert.deepEqual(
    [0, 1, 2, 3].map((x) => pixel(grey, x, 0)[3]),
    [255, 255, 0, 255],
  );
  const wide = decodePng(png({ width: 3, height: 1, depth: 16, colour: 0, sample: (x) => 0x0100 + x, before: [chunk('tRNS', [1, 1])] }));
  assert.deepEqual(
    [0, 1, 2].map((x) => pixel(wide, x, 0)[3]),
    [255, 0, 255],
    'all 16 bits are compared',
  );
  const rgb = decodePng(png({ width: 3, height: 1, depth: 8, colour: 2, sample: (x, _y, c) => x * 10 + c, before: [chunk('tRNS', [0, 10, 0, 11, 0, 12])] }));
  assert.deepEqual(
    [0, 1, 2].map((x) => pixel(rgb, x, 0)[3]),
    [255, 0, 255],
  );
  const rgb16 = decodePng(
    png({ width: 2, height: 1, depth: 16, colour: 2, sample: (x) => 0x1230 + x, before: [chunk('tRNS', [0x12, 0x31, 0x12, 0x31, 0x12, 0x31])] }),
  );
  assert.deepEqual(
    [0, 1].map((x) => pixel(rgb16, x, 0)[3]),
    [255, 0],
  );
  const colours = [chunk('PLTE', [1, 2, 3, 4, 5, 6, 7, 8, 9]), chunk('tRNS', [0, 100])];
  const pal = decodePng(png({ width: 3, height: 1, depth: 8, colour: 3, sample: at, before: colours }));
  assert.deepEqual(
    [0, 1, 2].map((x) => pixel(pal, x, 0)),
    [
      [1, 2, 3, 0],
      [4, 5, 6, 100],
      [7, 8, 9, 255],
    ],
  );
});

const small = { width: 16, height: 16, depth: 8, colour: 6, sample: (x: number, y: number, c: number) => (x * y + c * 40) & 255 };

test('every way of packing: stored, fixed codes, codes of its own, long distances', () => {
  const spec = { ...small, width: 200, height: 90, sample: (x: number, y: number, c: number) => (y > 60 ? noise(x, y - 60, c) : (x * 3 + y) >> c) & 255 };
  const want = decodePng(png(spec)).data;
  for (const options of [
    { level: 0 },
    { level: 1 },
    { level: 9 },
    { strategy: Z.Z_FIXED },
    { strategy: Z.Z_HUFFMAN_ONLY },
    { strategy: Z.Z_RLE },
    { memLevel: 1 },
  ]) {
    const got = decodePng(png({ ...spec, pack: (raw) => new Uint8Array(deflateSync(raw, options)) }));
    assert.equal(Buffer.compare(got.data, want), 0, JSON.stringify(options));
  }
});

test('what is not the picture is left out of the file: notes, places, profiles, and what comes after the end', () => {
  const secret = (type: string): number[] => chunk(type, new TextEncoder().encode('Author\0somebody, somewhere'));
  const plain = png(small);
  const dirty = Uint8Array.from([...png({ ...small, before: [secret('tEXt'), secret('eXIf'), secret('iCCP')], after: [secret('zTXt')] }), 1, 2, 3, 4]);
  const { bytes, picture } = cleanPng(dirty);
  assert.equal(Buffer.compare(bytes, plain), 0, 'the file is the one without them');
  assert.equal(Buffer.compare(picture.data, decodePng(plain).data), 0);
  assert.ok(!Buffer.from(bytes).includes('somebody'));
  const pal = png({
    width: 3,
    height: 1,
    depth: 8,
    colour: 3,
    sample: (x) => x,
    before: [chunk('PLTE', [1, 2, 3, 4, 5, 6, 7, 8, 9]), chunk('tRNS', [0, 100])],
  });
  assert.equal(Buffer.compare(cleanPng(pal).bytes, pal), 0, 'the palette and its transparency stay');
});

test('a file that is not a sound picture is refused with a sentence', () => {
  const good = png(small);
  const changed = (at: number, value: number): Uint8Array => {
    const b = good.slice();
    b[at] = value;
    return b;
  };
  const header = (h: number[]): Uint8Array =>
    Uint8Array.from([...SIGNATURE, ...chunk('IHDR', h), ...chunk('IDAT', deflateSync(new Uint8Array(4))), ...chunk('IEND', [])]);
  const size = (w: number, h: number): Uint8Array => header([...u32(w), ...u32(h), 8, 6, 0, 0, 0]);
  const packed = (data: Uint8Array): Uint8Array => png({ ...small, pack: () => data });
  const raw = Uint8Array.from(lines(small, { x: 0, y: 0, dx: 1, dy: 1 }));
  const cases: [string, Uint8Array, RegExp][] = [
    ['empty', new Uint8Array(0), /not a PNG/],
    ['another format', new TextEncoder().encode('GIF89a and so on, long enough to have a header'), /not a PNG/],
    ['only the start', good.subarray(0, 20), /ends too early/],
    ['cut in the data', good.subarray(0, good.length - 30), /ends too early/],
    ['cut before the end', good.subarray(0, good.length - 12), /ends too early/],
    ['one byte changed', changed(60, (good[60] as number) ^ 1), /checksum/],
    ['no size', size(0, 4), /no size/],
    ['too wide', size(PICTURE_LIMITS.side + 1, 1), /2049x1 pixels; the most is 2048x2048/],
    ['too large to count', size(0xffffffff, 0xffffffff), /4294967295x4294967295/],
    ['a kind that is not', header([...u32(1), ...u32(1), 8, 5, 0, 0, 0]), /does not have/],
    ['a depth that is not', header([...u32(1), ...u32(1), 4, 6, 0, 0, 0]), /does not have/],
    ['an interlace that is not', header([...u32(1), ...u32(1), 8, 6, 0, 0, 2]), /does not have/],
    ['no data', Uint8Array.from([...SIGNATURE, ...good.slice(8, 33), ...chunk('IEND', [])]), /no picture in it/],
    ['a needed part that is not known', png({ ...small, before: [chunk('ABCD', [1])] }), /does not know \("ABCD"\)/],
    ['data in two places', png({ ...small, pieces: 40, before: [chunk('IDAT', []), chunk('tEXt', [])] }), /in pieces/],
    ['no palette', png({ ...small, depth: 8, colour: 3, sample: () => 0 }), /palette is missing/],
    ['a colour outside the palette', png({ ...small, colour: 3, sample: () => 9, before: [chunk('PLTE', [1, 2, 3])] }), /not in its palette/],
    ['a palette that is no list of colours', png({ ...small, colour: 3, sample: () => 0, before: [chunk('PLTE', [1, 2, 3, 4])] }), /palette is wrong/],
    ['two palettes', png({ ...small, colour: 3, sample: () => 0, before: [chunk('PLTE', [1, 2, 3]), chunk('PLTE', [1, 2, 3])] }), /palette is wrong/],
    [
      'more alphas than colours',
      png({ ...small, colour: 3, sample: () => 0, before: [chunk('PLTE', [1, 2, 3]), chunk('tRNS', [1, 2])] }),
      /transparency is wrong/,
    ],
    ['a transparent colour beside an alpha', png({ ...small, before: [chunk('tRNS', [1, 2])] }), /transparency is wrong/],
    ['an unknown filter', png({ ...small, filter: () => 7 }), /unknown filter/],
    ['data that is not packed', packed(raw.slice(0, 200)), /cannot be unpacked/],
    ['data without its wrapping', packed(new Uint8Array(deflateRawSync(raw))), /cannot be unpacked/],
    ['a wrong sum at the end', packed(new Uint8Array(deflateSync(raw)).map((v, i, a) => (i === a.length - 1 ? v ^ 1 : v))), /cannot be unpacked/],
    ['less than the size says', packed(new Uint8Array(deflateSync(raw.subarray(1)))), /part of the picture is missing/],
    ['more than the size says', packed(new Uint8Array(deflateSync(Uint8Array.from([...raw, 0])))), /holds more than/],
    ['a distance back before the start', packed(Uint8Array.from([0x78, 0x9c, 0x03 | (2 << 3), 0x02, 0, 0, 0, 0, 0, 0])), /damaged/],
  ];
  for (const [name, bytes, message] of cases) {
    assert.throws(
      () => decodePng(bytes),
      (e: unknown) => e instanceof PngError && message.test(e.message) && e.message.endsWith('.'),
      name,
    );
  }
  const huge = new Uint8Array(PICTURE_LIMITS.bytes + 1);
  huge.set(good);
  assert.throws(() => decodePng(huge), /17825793 bytes; the most is 17825792/);
});

test('a small file that unpacks to a lot is refused before it has been unpacked', () => {
  const bomb = png({ ...small, pack: () => new Uint8Array(deflateSync(new Uint8Array(200_000_000), { level: 9 })) });
  assert.ok(bomb.length < 250_000, `${bomb.length} bytes that hold 200 MB`);
  const start = performance.now();
  assert.throws(() => decodePng(bomb), /holds more than/);
  assert.ok(performance.now() - start < 300, 'it stopped at the size of the picture');
});

test('no damage gets past the reader: a file changed at random is a picture of the right size or a PngError, quickly', () => {
  const files = [
    png({ ...small, filter: (r) => r % 5 }),
    png({ ...small, interlaced: true, pieces: 50 }),
    png({
      ...small,
      colour: 3,
      depth: 4,
      sample: (x, y) => (x + y) & 7,
      before: [
        chunk(
          'PLTE',
          Array.from({ length: 24 }, (_, i) => i * 9),
        ),
      ],
    }),
    png({ ...small, width: 60, height: 40, pack: (r) => new Uint8Array(deflateSync(r, { strategy: Z.Z_FIXED })) }),
  ];
  let state = 99;
  const random = (n: number): number => {
    state = Math.imul(state, 1103515245) + 12345;
    return ((state >>> 8) & 0xffffff) % n;
  };
  /** Sets the checksums right again, so that the change gets past them to what lies behind. */
  const mend = (b: Uint8Array): void => {
    for (let at = 8; at + 12 <= b.length; ) {
      const n = (((b[at] as number) << 24) | ((b[at + 1] as number) << 16) | ((b[at + 2] as number) << 8) | (b[at + 3] as number)) >>> 0;
      if (at + 12 + n > b.length) return;
      b.set(u32(crc32(b.subarray(at + 4, at + 8 + n))), at + 8 + n);
      at += 12 + n;
    }
  };
  let refused = 0;
  let read = 0;
  let slowest = 0;
  for (let round = 0; round < 6000; round++) {
    const b = (files[round % files.length] as Uint8Array).slice();
    for (let k = 1 + random(4); k > 0; k--) b[8 + random(b.length - 8)] = random(256);
    if (round % 3 !== 0) mend(b);
    const start = performance.now();
    try {
      const p = decodePng(round % 7 === 0 ? b.subarray(0, random(b.length)) : b);
      assert.equal(p.data.length, p.width * p.height * 4);
      read++;
    } catch (e) {
      assert.ok(e instanceof PngError, `round ${round}: ${e instanceof Error ? e.stack : e}`);
      refused++;
    }
    slowest = Math.max(slowest, performance.now() - start);
  }
  assert.ok(refused > 3000 && read > 50, `${refused} refused, ${read} read`);
  assert.ok(slowest < 1000, `the slowest took ${slowest} ms`);
});

test('base64 text and bytes: there and back, and nothing else is taken', () => {
  for (const n of [0, 1, 2, 3, 4, 100_000]) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => noise(i, 0, 0) & 255);
    const text = base64OfBytes(bytes);
    assert.equal(text, Buffer.from(bytes).toString('base64'));
    assert.equal(Buffer.compare(bytesOfBase64(text) as Uint8Array, bytes), 0);
  }
  for (const bad of ['A', 'AAA', 'AAA*', 'AA==AAAA', ' AAA', 'AAAA\n', 'data:image/png;base64,AAAA', 'A===', '_-_-'])
    assert.equal(bytesOfBase64(bad), undefined, bad);
});
