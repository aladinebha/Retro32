/**
 * PNG files, the pictures a person brings into a project (ADR 0023).
 *
 * One reader for the page, the game, the Worker and Node, so that a picture has the same pixels everywhere, and so that nothing has to wait for it.
 * Every byte of the file is taken as hostile: sizes are checked before anything is allocated, the packed data may unpack to exactly what the size of
 * the picture says and not one byte more, and whatever is not a picture ends in a `PngError` with a sentence that can be shown.
 *
 * It reads every kind of PNG there is (grey, colours, palette, with or without alpha, 1 to 16 bits, interlaced). Colour profiles and gamma are not
 * applied: a pixel has the numbers the file has. 16 bits are cut to 8.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { adler32, CHANNELS, crc32, DISTANCE_BASE, DISTANCE_EXTRA, LENGTH_BASE, LENGTH_EXTRA, paeth, SIGNATURE } from './png-format.ts';
import { finish } from './portions.ts';

/** What is wrong with a file, as a sentence for the person who chose it. */
export class PngError extends Error {
  override readonly name = 'PngError';
}

export interface PictureLimits {
  side: number;
  bytes: number;
}

export const PICTURE_LIMITS = {
  /** Pixels on a side: every WebGL2 device can hold a picture this large. */
  side: 2048,
  /** Bytes of the file, 17 MiB: a picture of the largest size with a different colour in every pixel still fits. */
  bytes: 17_825_792,
} as const;

const DEPTHS: Readonly<Record<number, readonly number[]>> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
/** The passes of an interlaced picture: first column, first row, and the steps between columns and rows. */
const PASSES = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

interface Chunk {
  type: string;
  /** Where the chunk is in the file, from its length to its checksum. */
  start: number;
  end: number;
  data: Uint8Array;
}

interface Header {
  width: number;
  height: number;
  depth: number;
  colour: number;
  interlaced: boolean;
}

interface Parsed extends Header {
  palette: Uint8Array | undefined;
  /** The transparency chunk: an alpha for each palette entry, or the one colour that is transparent. */
  alpha: Uint8Array | undefined;
  packed: Uint8Array;
  /** The chunks that are the picture, in order. */
  keep: Chunk[];
}

const u32 = (b: Uint8Array, at: number): number =>
  (((b[at] as number) << 24) | ((b[at + 1] as number) << 16) | ((b[at + 2] as number) << 8) | (b[at + 3] as number)) >>> 0;

export const isPng = (bytes: Uint8Array): boolean => SIGNATURE.every((v, i) => bytes[i] === v);

function chunkAt(bytes: Uint8Array, start: number): Chunk {
  if (start + 12 > bytes.length) throw new PngError('The picture file ends too early; it is damaged or was not copied completely.');
  const length = u32(bytes, start);
  const end = start + 12 + length;
  if (end > bytes.length) throw new PngError('The picture file ends too early; it is damaged or was not copied completely.');
  const type = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
  if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes, start + 4, end - 4) !== u32(bytes, end - 4))
    throw new PngError('The picture file is damaged (a checksum does not match).');
  return { type, start, end, data: bytes.subarray(start + 8, end - 4) };
}

function headerOf(bytes: Uint8Array, limits: PictureLimits): { chunk: Chunk; header: Header } {
  if (!isPng(bytes)) throw new PngError('This is not a PNG picture.');
  if (bytes.length > limits.bytes)
    throw new PngError(`The picture file is ${bytes.length} bytes; the most is ${limits.bytes} (${Math.floor(limits.bytes / 1024)} KB).`);
  const chunk = chunkAt(bytes, SIGNATURE.length);
  const d = chunk.data;
  if (chunk.type !== 'IHDR' || d.length !== 13) throw new PngError('The picture file does not start with its size, as a PNG has to.');
  const [width, height] = [u32(d, 0), u32(d, 4)];
  const [depth, colour, compression, filter, interlace] = d.subarray(8) as unknown as [number, number, number, number, number];
  if (width < 1 || height < 1) throw new PngError('The picture has no size.');
  if (width > limits.side || height > limits.side) throw new PngError(`The picture is ${width}x${height} pixels; the most is ${limits.side}x${limits.side}.`);
  if (!DEPTHS[colour]?.includes(depth) || compression !== 0 || filter !== 0 || interlace > 1)
    throw new PngError('The picture file says it is of a kind that PNG does not have.');
  return { chunk, header: { width, height, depth, colour, interlaced: interlace === 1 } };
}

/** The size of a picture, from the start of its file; the rest is not looked at. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const { width, height } = headerOf(bytes, PICTURE_LIMITS).header;
  return { width, height };
}

function parse(bytes: Uint8Array, limits: PictureLimits): Parsed {
  const { chunk: first, header } = headerOf(bytes, limits);
  const keep = [first];
  const packed: Uint8Array[] = [];
  let palette: Uint8Array | undefined;
  let alpha: Uint8Array | undefined;
  for (let at = first.end, before = first.type; ; ) {
    const c = chunkAt(bytes, at);
    const known = c.type === 'PLTE' || c.type === 'tRNS' || c.type === 'IDAT' || c.type === 'IEND';
    // A capital first letter says that a picture cannot be shown without understanding the chunk.
    if (!known && (c.type.charCodeAt(0) & 32) === 0) throw new PngError(`The picture file needs something this editor does not know ("${c.type}").`);
    if (c.type === 'IDAT') {
      if (packed.length > 0 && before !== 'IDAT') throw new PngError('The picture file is damaged (its data is in pieces).');
      packed.push(c.data);
    } else if (c.type === 'PLTE') {
      if (palette || packed.length > 0 || c.data.length === 0 || c.data.length % 3 !== 0 || c.data.length > 768)
        throw new PngError('The picture file is damaged (its palette is wrong).');
      palette = c.data;
    } else if (c.type === 'tRNS') {
      if (alpha || packed.length > 0) throw new PngError('The picture file is damaged (its transparency is wrong).');
      alpha = c.data;
    }
    if (known) keep.push(c);
    if (c.type === 'IEND') break;
    before = c.type;
    at = c.end;
  }
  const { colour } = header;
  if (packed.length === 0) throw new PngError('The picture file has no picture in it.');
  if (colour === 3 && !palette) throw new PngError('The picture file is damaged (its palette is missing).');
  if (alpha && (colour === 0 ? alpha.length !== 2 : colour === 2 ? alpha.length !== 6 : colour !== 3 || alpha.length * 3 > (palette?.length ?? 0)))
    throw new PngError('The picture file is damaged (its transparency is wrong).');
  let all = packed[0] as Uint8Array;
  if (packed.length > 1) {
    all = new Uint8Array(packed.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of packed) {
      all.set(p, at);
      at += p.length;
    }
  }
  return { ...header, palette, alpha, packed: all, keep };
}

/** The pixels of a PNG file, four bytes each (red, green, blue, alpha, not multiplied by it). */
export function decodePng(bytes: Uint8Array, limits: PictureLimits = PICTURE_LIMITS): ImageData8 {
  return finish(decodingPng(bytes, limits));
}

/** The same in small steps, for a page that has other things to do meanwhile. */
export function* decodingPng(bytes: Uint8Array, limits: PictureLimits = PICTURE_LIMITS): Generator<undefined, ImageData8> {
  const p = parse(bytes, limits);
  const { width, height, depth, colour } = p;
  const bits = depth * (CHANNELS[colour] as number);
  const parts = (p.interlaced ? PASSES : ([[0, 0, 1, 1]] as const))
    .map(([x, y, dx, dy]) => ({ x, y, dx, dy, w: Math.ceil((width - x) / dx), h: Math.ceil((height - y) / dy) }))
    .filter((q) => q.w > 0 && q.h > 0);
  const size = parts.reduce((n, q) => n + q.h * (1 + Math.ceil((q.w * bits) / 8)), 0);
  const raw = yield* unpack(p.packed, size);
  const out = new Uint8Array(width * height * 4);
  const bpp = Math.max(1, bits >> 3);
  let at = 0;
  for (const q of parts) {
    const stride = Math.ceil((q.w * bits) / 8);
    // The line above the first one counts as zeros.
    let above: Uint8Array = new Uint8Array(stride);
    for (let row = 0; row < q.h; row++) {
      if (row % ROWS === ROWS - 1) yield;
      above = unfilter(raw, at + row * (stride + 1), above, bpp);
      const line = at + row * (stride + 1) + 1;
      paint(p, raw, line, q.w, out, ((q.y + row * q.dy) * width + q.x) * 4, q.dx * 4);
    }
    at += q.h * (stride + 1);
  }
  return { width, height, data: out };
}

/**
 * The pixels of the picture files of a project, by their path in it. An error names the file. A page keeps the files, which are small, and
 * unpacks them again when the browser has lost what was made of them.
 */
export function unpackPictures(files: ReadonlyMap<string, Uint8Array>): Map<string, ImageData8> {
  const out = new Map<string, ImageData8>();
  for (const [source, bytes] of files) {
    try {
      out.set(source, decodePng(bytes));
    } catch (e) {
      throw new Error(`${source}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}

/**
 * The same file with the picture alone: notes, dates, places, colour profiles and anything after the end are left out, so that a game does not give away
 * what a camera or a paint program wrote into the file. Reads the whole picture first; throws when that fails.
 */
export function cleanPng(bytes: Uint8Array): { bytes: Uint8Array; picture: ImageData8 } {
  const picture = decodePng(bytes);
  const { keep } = parse(bytes, PICTURE_LIMITS);
  const out = new Uint8Array(SIGNATURE.length + keep.reduce((n, c) => n + c.end - c.start, 0));
  out.set(SIGNATURE);
  let at = SIGNATURE.length;
  for (const c of keep) {
    out.set(bytes.subarray(c.start, c.end), at);
    at += c.end - c.start;
  }
  return { bytes: out, picture };
}

/** Lines of a picture, and bytes of its data, after which the page gets its turn. */
const ROWS = 64;
const BYTES = 65_536;

/** Turns the differences in the line at `at` back into values, in place, and gives the line. It starts with the number of its filter. */
function unfilter(raw: Uint8Array, at: number, above: Uint8Array, bpp: number): Uint8Array {
  const stride = above.length;
  const line = raw.subarray(at + 1, at + 1 + stride);
  const filter = raw[at] as number;
  if (filter === 1) {
    for (let i = bpp; i < stride; i++) line[i] = (line[i] as number) + (line[i - bpp] as number);
  } else if (filter === 2) {
    for (let i = 0; i < stride; i++) line[i] = (line[i] as number) + (above[i] as number);
  } else if (filter === 3) {
    for (let i = 0; i < stride; i++) line[i] = (line[i] as number) + (((i < bpp ? 0 : (line[i - bpp] as number)) + (above[i] as number)) >> 1);
  } else if (filter === 4) {
    for (let i = 0; i < stride; i++) {
      const left = i < bpp ? 0 : (line[i - bpp] as number);
      const up = above[i] as number;
      line[i] = (line[i] as number) + paeth(left, up, i < bpp ? 0 : (above[i - bpp] as number));
    }
  } else if (filter !== 0) throw new PngError('The picture file is damaged (a line has an unknown filter).');
  return line;
}

/** Writes one line of samples as pixels, `step` bytes apart. */
function paint(p: Parsed, raw: Uint8Array, line: number, count: number, out: Uint8Array, start: number, step: number): void {
  const { depth, colour, palette, alpha } = p;
  const wide = depth === 16;
  // The bytes of the transparent colour, two for each sample as the file has them.
  const key = colour === 0 || colour === 2 ? alpha : undefined;
  let at = line;
  let to = start;
  const put = (r: number, g: number, b: number, a: number): void => {
    out[to] = r;
    out[to + 1] = g;
    out[to + 2] = b;
    out[to + 3] = a;
    to += step;
  };
  if (colour === 0 || colour === 3) {
    if (!wide) {
      const mask = (1 << depth) - 1;
      const secret = key ? (((key[0] as number) << 8) | (key[1] as number)) & 0xffff : -1;
      for (let i = 0; i < count; i++) {
        const bit = i * depth;
        const v = ((raw[line + (bit >> 3)] as number) >> (8 - depth - (bit & 7))) & mask;
        if (colour === 0) {
          const grey = (v * 255) / mask;
          put(grey, grey, grey, v === secret ? 0 : 255);
        } else {
          const e = v * 3;
          if (!palette || e >= palette.length) throw new PngError('The picture file is damaged (it uses a colour that is not in its palette).');
          put(palette[e] as number, palette[e + 1] as number, palette[e + 2] as number, alpha && v < alpha.length ? (alpha[v] as number) : 255);
        }
      }
      return;
    }
    for (let i = 0; i < count; i++, at += 2) {
      const grey = raw[at] as number;
      put(grey, grey, grey, key && grey === key[0] && raw[at + 1] === key[1] ? 0 : 255);
    }
    return;
  }
  const n = wide ? 2 : 1;
  if (colour === 4) {
    for (let i = 0; i < count; i++, at += 2 * n) {
      const grey = raw[at] as number;
      put(grey, grey, grey, raw[at + n] as number);
    }
    return;
  }
  if (colour === 6) {
    for (let i = 0; i < count; i++, at += 4 * n) put(raw[at] as number, raw[at + n] as number, raw[at + 2 * n] as number, raw[at + 3 * n] as number);
    return;
  }
  for (let i = 0; i < count; i++, at += 3 * n) {
    let hidden = key !== undefined;
    for (let s = 0; key && hidden && s < 3; s++)
      hidden = wide ? raw[at + 2 * s] === key[2 * s] && raw[at + 2 * s + 1] === key[2 * s + 1] : key[2 * s] === 0 && raw[at + s] === key[2 * s + 1];
    put(raw[at] as number, raw[at + n] as number, raw[at + 2 * n] as number, hidden ? 0 : 255);
  }
}

// -- unpacking (zlib, RFC 1950 and 1951) --------------------------------------------------------------------------------------------

const damaged = (): PngError => new PngError('The picture file is damaged (its data cannot be unpacked).');

const FAST = 9;
/** The order in which a block gives the lengths of the codes that give the lengths. */
const LENGTHS_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A prefix code: codes of up to nine bits are looked up in one step, longer ones length by length. */
interface Code {
  /** For the next nine bits: the symbol times 16 plus the length of its code, or 0. */
  fast: Uint16Array;
  /** For each length: how many codes have it. */
  count: Uint16Array;
  /** The symbols in order of their codes. */
  symbols: Uint16Array;
}

function codeOf(lengths: Uint8Array): Code {
  const count = new Uint16Array(16);
  for (const n of lengths) count[n] = (count[n] as number) + 1;
  count[0] = 0;
  const next = new Uint16Array(16);
  const place = new Uint16Array(16);
  let room = 1;
  let used = 0;
  for (let n = 1, code = 0, at = 0; n < 16; n++) {
    room = room * 2 - (count[n] as number);
    // More codes than there is room for would mean two readings of the same bits.
    if (room < 0) throw damaged();
    code = (code + (count[n - 1] as number)) << 1;
    next[n] = code;
    place[n] = at;
    at += count[n] as number;
    used = at;
  }
  // A code with gaps is allowed only as a single code (a block with one distance, or with none).
  if (room > 0 && used > 1) throw damaged();
  const symbols = new Uint16Array(used);
  const fast = new Uint16Array(1 << FAST);
  for (let s = 0; s < lengths.length; s++) {
    const n = lengths[s] as number;
    if (n === 0) continue;
    const code = next[n] as number;
    next[n] = code + 1;
    symbols[place[n] as number] = s;
    place[n] = (place[n] as number) + 1;
    if (n > FAST) continue;
    // The bits of a code arrive with the first one lowest.
    let bits = 0;
    for (let i = 0; i < n; i++) bits |= ((code >> i) & 1) << (n - 1 - i);
    for (; bits < 1 << FAST; bits += 1 << n) fast[bits] = (s << 4) | n;
  }
  return { fast, count, symbols };
}

let fixed: { lengths: Code; distances: Code } | undefined;
function fixedCodes(): { lengths: Code; distances: Code } {
  fixed ??= {
    lengths: codeOf(new Uint8Array(288).map((_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))),
    distances: codeOf(new Uint8Array(32).fill(5)),
  };
  return fixed;
}

class Bits {
  private readonly bytes: Uint8Array;
  private at: number;
  private hold = 0;
  private have = 0;

  constructor(bytes: Uint8Array, at: number) {
    this.bytes = bytes;
    this.at = at;
  }

  /** Makes sure of 16 bits or more; past the end of the data they are zeros, and `take` finds out. */
  private fill(): void {
    while (this.have <= 16) {
      this.hold |= (this.at < this.bytes.length ? (this.bytes[this.at] as number) : 0) << this.have;
      this.at++;
      this.have += 8;
    }
  }

  private drop(n: number): void {
    this.hold >>>= n;
    this.have -= n;
    if (this.at - (this.have >> 3) > this.bytes.length) throw damaged();
  }

  /** The next `n` bits (0 to 16) as a number. */
  take(n: number): number {
    this.fill();
    const v = this.hold & ((1 << n) - 1);
    this.drop(n);
    return v;
  }

  symbol(code: Code): number {
    this.fill();
    const quick = code.fast[this.hold & ((1 << FAST) - 1)] as number;
    if (quick !== 0) {
      this.drop(quick & 15);
      return quick >> 4;
    }
    for (let n = 1, value = 0, first = 0, at = 0; n < 16; n++) {
      value |= (this.hold >> (n - 1)) & 1;
      const count = code.count[n] as number;
      if (value - first < count) {
        this.drop(n);
        return code.symbols[at + value - first] as number;
      }
      at += count;
      first = (first + count) << 1;
      value <<= 1;
    }
    throw damaged();
  }

  /** Goes to the next whole byte and gives the `n` bytes from there. */
  bytesOf(n: number): Uint8Array {
    const from = this.wholeByte();
    if (from + n > this.bytes.length) throw damaged();
    this.at = from + n;
    return this.bytes.subarray(from, from + n);
  }

  /** Where the next whole byte is; the bits that were read ahead are given back. */
  wholeByte(): number {
    this.at -= this.have >> 3;
    this.hold = 0;
    this.have = 0;
    return this.at;
  }
}

/** Unpacks zlib data that has to come out as exactly `size` bytes. */
function* unpack(packed: Uint8Array, size: number): Generator<undefined, Uint8Array> {
  const [a = 0, b = 0] = packed;
  if (packed.length < 6 || (a & 15) !== 8 || a >> 4 > 7 || (a * 256 + b) % 31 !== 0 || (b & 32) !== 0) throw damaged();
  const out = new Uint8Array(size);
  const bits = new Bits(packed, 2);
  let at = 0;
  let turn = BYTES;
  for (let last = false; !last; ) {
    if (at >= turn) {
      yield;
      turn = at + BYTES;
    }
    last = bits.take(1) === 1;
    const type = bits.take(2);
    if (type === 0) {
      const [n0, n1, m0, m1] = bits.bytesOf(4) as unknown as [number, number, number, number];
      const n = n0 | (n1 << 8);
      if ((n ^ 0xffff) !== (m0 | (m1 << 8))) throw damaged();
      if (at + n > size) throw tooMuch();
      out.set(bits.bytesOf(n), at);
      at += n;
      continue;
    }
    if (type === 3) throw damaged();
    const codes = type === 1 ? fixedCodes() : blockCodes(bits);
    for (;;) {
      const s = bits.symbol(codes.lengths);
      if (s < 256) {
        if (at >= size) throw tooMuch();
        out[at++] = s;
        continue;
      }
      if (s === 256) break;
      const extra = LENGTH_EXTRA[s - 257];
      if (extra === undefined) throw damaged();
      const length = (LENGTH_BASE[s - 257] as number) + bits.take(extra);
      const d = bits.symbol(codes.distances);
      const more = DISTANCE_EXTRA[d];
      if (more === undefined) throw damaged();
      const distance = (DISTANCE_BASE[d] as number) + bits.take(more);
      if (distance > at) throw damaged();
      if (at + length > size) throw tooMuch();
      for (const end = at + length; at < end; at++) out[at] = out[at - distance] as number;
    }
  }
  if (at !== size) throw new PngError('The picture file is damaged (part of the picture is missing).');
  if (adler32(out) !== u32(bits.bytesOf(4), 0)) throw damaged();
  return out;
}

const tooMuch = (): PngError => new PngError('The picture file is damaged (it holds more than the size of the picture says).');

function blockCodes(bits: Bits): { lengths: Code; distances: Code } {
  const [l, d, c] = [bits.take(5) + 257, bits.take(5) + 1, bits.take(4) + 4];
  if (l > 286 || d > 30) throw damaged();
  const first = new Uint8Array(19);
  for (let i = 0; i < c; i++) first[LENGTHS_ORDER[i] as number] = bits.take(3);
  const code = codeOf(first);
  const lengths = new Uint8Array(l + d);
  for (let i = 0; i < l + d; ) {
    const s = bits.symbol(code);
    if (s < 16) {
      lengths[i++] = s;
      continue;
    }
    if (s === 16 && i === 0) throw damaged();
    const value = s === 16 ? (lengths[i - 1] as number) : 0;
    const times = s === 16 ? 3 + bits.take(2) : s === 17 ? 3 + bits.take(3) : 11 + bits.take(7);
    if (i + times > l + d) throw damaged();
    lengths.fill(value, i, i + times);
    i += times;
  }
  // Without a code for "end of block" the block would never end.
  if (lengths[256] === 0) throw damaged();
  return { lengths: codeOf(lengths.subarray(0, l)), distances: codeOf(lengths.subarray(l)) };
}
