/**
 * Writes PNG files: pictures drawn as text (`sprite.draw`), the art of the templates, and what the editor changes on a picture (ADR 0023).
 *
 * The same picture gives the same bytes on every machine, which a browser's own writer does not promise. Up to 256 colours become a palette, which is
 * what pixel art needs; the packing is plain (repeats, and the codes every reader knows), so a photograph gets larger than another program would make it.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { adler32, CHANNELS, crc32, DISTANCE_BASE, DISTANCE_EXTRA, LENGTH_BASE, LENGTH_EXTRA, paeth, SIGNATURE } from './png-format.ts';

export function encodePng(picture: ImageData8): Uint8Array {
  const { width, height, data } = picture;
  const palette = paletteOf(data);
  const parts: Uint8Array[] = [Uint8Array.from(SIGNATURE)];
  const head = (depth: number, colour: number) => chunk('IHDR', Uint8Array.from([...u32(width), ...u32(height), depth, colour, 0, 0, 0]));
  if (palette) {
    const { colours, clear } = palette;
    const depth = colours.length <= 2 ? 1 : colours.length <= 4 ? 2 : colours.length <= 16 ? 4 : 8;
    parts.push(head(depth, 3));
    parts.push(chunk('PLTE', Uint8Array.from(colours.flatMap((c) => [c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255]))));
    if (clear > 0)
      parts.push(
        chunk(
          'tRNS',
          Uint8Array.from(colours.slice(0, clear), (c) => c & 255),
        ),
      );
    parts.push(chunk('IDAT', pack(paletteLines(picture, depth, palette.index))));
  } else {
    parts.push(head(8, 6), chunk('IDAT', pack(filteredLines(picture))));
  }
  parts.push(chunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  out.set(u32(data.length), 0);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  out.set(u32(crc32(out, 4, 8 + data.length)), 8 + data.length);
  return out;
}

interface Palette {
  colours: number[];
  /** How many colours at the front are not solid. */
  clear: number;
  index: Map<number, number>;
}

const colourAt = (data: ArrayLike<number>, i: number): number =>
  (((data[i] as number) << 24) | ((data[i + 1] as number) << 16) | ((data[i + 2] as number) << 8) | (data[i + 3] as number)) >>> 0;

/** The colours of a picture, those that are not solid first, or `undefined` when there are more than a palette holds. */
function paletteOf(data: ArrayLike<number>): Palette | undefined {
  const seen = new Set<number>();
  for (let i = 0; i < data.length; i += 4) {
    seen.add(colourAt(data, i));
    if (seen.size > 256) return undefined;
  }
  const solid = [...seen].filter((c) => (c & 255) === 255);
  const colours = [...[...seen].filter((c) => (c & 255) !== 255), ...solid];
  return { colours, clear: colours.length - solid.length, index: new Map(colours.map((c, i) => [c, i])) };
}

function paletteLines({ width, height, data }: ImageData8, depth: number, index: ReadonlyMap<number, number>): Uint8Array {
  const stride = Math.ceil((width * depth) / 8);
  const out = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const line = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const bit = x * depth;
      const at = line + (bit >> 3);
      out[at] = (out[at] as number) | ((index.get(colourAt(data, (y * width + x) * 4)) as number) << (8 - depth - (bit & 7)));
    }
  }
  return out;
}

/** The lines of a picture in full colours, each with the filter that leaves the smallest numbers. */
function filteredLines({ width, height, data }: ImageData8): Uint8Array {
  const bpp = CHANNELS[6] as number;
  const stride = width * bpp;
  const out = new Uint8Array((stride + 1) * height);
  const tried = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    let best = 0;
    let least = Number.POSITIVE_INFINITY;
    for (let f = 0; f < 5; f++) {
      const line = tried[f] as Uint8Array;
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const at = y * stride + i;
        const left = i >= bpp ? (data[at - bpp] as number) : 0;
        const up = y > 0 ? (data[at - stride] as number) : 0;
        const corner = i >= bpp && y > 0 ? (data[at - stride - bpp] as number) : 0;
        const guess = f === 0 ? 0 : f === 1 ? left : f === 2 ? up : f === 3 ? (left + up) >> 1 : paeth(left, up, corner);
        const v = ((data[at] as number) - guess) & 255;
        line[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < least) {
        least = sum;
        best = f;
      }
    }
    out[y * (stride + 1)] = best;
    out.set(tried[best] as Uint8Array, y * (stride + 1) + 1);
  }
  return out;
}

const WINDOW = 32_768;
const LONGEST = 258;
const HASHES = 1 << 15;
/** How many earlier places are looked at for a repeat. */
const TRIES = 48;

/** Packs bytes as a zlib stream: repeats are found, and written with the fixed codes. */
function pack(raw: Uint8Array): Uint8Array {
  // Nine bits for a byte is the worst case.
  const out = new Uint8Array(Math.ceil((raw.length * 9) / 8) + 16);
  out[0] = 0x78;
  out[1] = 0x01;
  let at = 2;
  let held = 0;
  let count = 0;
  const bits = (value: number, n: number): void => {
    held |= value << count;
    count += n;
    while (count >= 8) {
      out[at++] = held & 255;
      held >>>= 8;
      count -= 8;
    }
  };
  /** A code goes in with its first bit first, other numbers with their last bit first. */
  const code = (value: number, n: number): void => {
    let turned = 0;
    for (let i = 0; i < n; i++) turned |= ((value >> i) & 1) << (n - 1 - i);
    bits(turned, n);
  };
  const symbol = (s: number): void => {
    if (s < 144) code(0x30 + s, 8);
    else if (s < 256) code(0x190 + s - 144, 9);
    else if (s < 280) code(s - 256, 7);
    else code(0xc0 + s - 280, 8);
  };
  const place = (table: readonly number[], v: number): number => {
    let i = table.length - 1;
    while ((table[i] as number) > v) i--;
    return i;
  };

  const newest = new Int32Array(HASHES).fill(-1);
  const older = new Int32Array(raw.length).fill(-1);
  const hash = (i: number): number => (((raw[i] as number) << 10) ^ ((raw[i + 1] as number) << 5) ^ (raw[i + 2] as number)) & (HASHES - 1);
  const remember = (i: number): void => {
    if (i + 2 >= raw.length) return;
    const h = hash(i);
    older[i] = newest[h] as number;
    newest[h] = i;
  };

  bits(1, 1); // the last block
  bits(1, 2); // the fixed codes
  for (let i = 0; i < raw.length; ) {
    let length = 0;
    let distance = 0;
    if (i + 2 < raw.length) {
      const most = Math.min(LONGEST, raw.length - i);
      let from = newest[hash(i)] as number;
      for (let tries = 0; from >= 0 && i - from <= WINDOW && tries < TRIES; tries++, from = older[from] as number) {
        let n = 0;
        while (n < most && raw[from + n] === raw[i + n]) n++;
        if (n > length) {
          length = n;
          distance = i - from;
          if (n === most) break;
        }
      }
    }
    if (length < 3) {
      symbol(raw[i] as number);
      remember(i++);
      continue;
    }
    const l = place(LENGTH_BASE, length);
    symbol(257 + l);
    bits(length - (LENGTH_BASE[l] as number), LENGTH_EXTRA[l] as number);
    const d = place(DISTANCE_BASE, distance);
    code(d, 5);
    bits(distance - (DISTANCE_BASE[d] as number), DISTANCE_EXTRA[d] as number);
    for (const end = i + length; i < end; i++) remember(i);
  }
  symbol(256);
  if (count > 0) bits(0, 8 - count);
  out.set(u32(adler32(raw)), at);
  return out.slice(0, at + 4);
}
