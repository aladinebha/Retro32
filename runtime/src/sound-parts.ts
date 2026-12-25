/**
 * What is where in a sound file, also in one that is still arriving: the samples of a WAV file, the frames of an MP3 file, the pages of an OGG file. So a
 * song can be cut into parts that are small sound files of their own, and a browser can unpack it a few seconds at a time (ADR 0043). Nothing here
 * decodes MP3 or OGG.
 *
 * A small file can hold hours of silence, so a file is measured from what is in it and not from what it says about its length.
 */
import { MAX_FILE_SECONDS } from '@retro32/protocol/sound';

export type SoundFormat = 'wav' | 'mp3' | 'ogg';

/** What is wrong with a sound file, in a sentence. */
export class SoundFileError extends Error {
  override name = 'SoundFileError';
}

/** A part of a sound as a file of its own. */
export interface Cut {
  file: Uint8Array<ArrayBuffer>;
  /** Where in the whole sound it ends, in seconds. */
  ends: number;
  /** Where it begins, if nothing of it is left out when it is unpacked. Not known for the parts of an OGG file. */
  begins?: number;
}

/** A sound file that is read from its beginning on, as far as it is here. */
export interface SoundParts {
  readonly format: SoundFormat;
  readonly codec?: 'vorbis' | 'opus' | undefined;
  /** Samples a second and channels, 0 as long as they are not known. */
  readonly rate: number;
  readonly channels: number;
  /** Seconds of the sound in what has been read; how long it is, when that was everything. */
  readonly seconds: number;
  /** Reads on in the file, of which `b` is everything that is here. With `complete` nothing more comes. Throws a `SoundFileError`. */
  read(b: Uint8Array, complete: boolean): void;
  /** Cuts out what is between two places. A part begins earlier than asked for, since a decoder needs some time to get into it. */
  cut(b: Uint8Array, from: number, to: number): Cut;
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
const says = (b: Uint8Array, at: number, word: string): boolean => [...word].every((c, i) => b[at + i] === c.charCodeAt(0));
const joined = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

// -- WAV --------------------------------------------------------------------------------------------------------------

/** Samples around a part of a WAV file: a browser that changes the samples a second looks at the neighbours of each. */
const WAV_AROUND = 64;

export class WavParts implements SoundParts {
  readonly format = 'wav';
  /** 1 whole numbers, 3 fractions. */
  kind = 0;
  channels = 0;
  rate = 0;
  bits = 0;
  /** The bytes with the samples; both 0 as long as they are not found. */
  from = 0;
  to = 0;
  /** What the file says about the size of the samples. */
  private size = 0;
  private at = 12;
  /** The bytes that say what the samples are. */
  private about: [from: number, to: number] = [0, 0];

  /** Bytes of one sample of all channels. */
  get width(): number {
    return (this.bits / 8) * this.channels;
  }

  private get samples(): number {
    return this.from ? Math.floor((this.to - this.from) / this.width) : 0;
  }

  get seconds(): number {
    return this.from ? this.samples / this.rate : 0;
  }

  read(b: Uint8Array, complete: boolean): void {
    const v = view(b);
    while (!this.from && this.at + 8 <= b.length) {
      const size = v.getUint32(this.at + 4, true);
      const from = this.at + 8;
      if (says(b, this.at, 'data')) {
        this.check();
        this.from = from;
        this.size = size;
      } else {
        // The next part of the file begins behind this one, so this one is here when that is looked at.
        if (from + size > b.length && !complete) return;
        if (says(b, this.at, 'fmt ') && size >= 16 && from + 16 <= b.length) {
          const tag = v.getUint16(from, true);
          this.kind = tag === 0xfffe && size >= 26 && from + 26 <= b.length ? v.getUint16(from + 24, true) : tag;
          this.channels = v.getUint16(from + 2, true);
          this.rate = v.getUint32(from + 4, true);
          this.bits = v.getUint16(from + 14, true);
          this.about = [this.at, Math.min(b.length, from + size)];
        }
        this.at = from + size + (size % 2);
      }
    }
    // A program that was interrupted has not written the size.
    if (this.from) this.to = Math.min(b.length, this.from + this.size);
    else if (complete) throw new SoundFileError('There is no sound in the WAV file.');
  }

  private check(): void {
    const { kind, bits, channels, rate } = this;
    if (!this.about[1]) throw new SoundFileError('The WAV file does not say what is in it.');
    if (!(kind === 1 && [8, 16, 24, 32].includes(bits)) && !(kind === 3 && [32, 64].includes(bits)))
      throw new SoundFileError('This kind of WAV file cannot be read. Save it with 16 bits (PCM).');
    if (channels < 1 || channels > 8 || rate < 1000 || rate > 384_000) throw new SoundFileError('The WAV file is damaged.');
  }

  cut(b: Uint8Array, from: number, to: number): Cut {
    const first = Math.max(0, Math.floor(from * this.rate) - WAV_AROUND);
    const last = Math.min(this.samples, Math.ceil(to * this.rate) + WAV_AROUND);
    const data = b.subarray(this.from + first * this.width, this.from + last * this.width);
    const about = b.subarray(...this.about);
    const file = joined(new Uint8Array(12), about, new Uint8Array(8), data);
    const v = view(file);
    const write = (at: number, word: string, size: number): void => {
      [...word].forEach((c, i) => void v.setUint8(at + i, c.charCodeAt(0)));
      v.setUint32(at + 4, size, true);
    };
    write(0, 'RIFF', file.length - 8);
    [...'WAVE'].forEach((c, i) => void v.setUint8(8 + i, c.charCodeAt(0)));
    write(12 + about.length, 'data', data.length);
    return { file, begins: first / this.rate, ends: last / this.rate };
  }
}

// -- MP3 --------------------------------------------------------------------------------------------------------------

const MP3_RATES = [44_100, 48_000, 32_000];
const MP3_KBPS = {
  first: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  later: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
/** Samples by which every decoder is late. */
const MP3_LATE = 529;
/** What a decoder gets before a part begins: a frame uses up to 511 bytes of those before it, and then its sound goes over into the next ones. */
const MP3_LEAD = { frames: 10, bytes: 1024 };

interface Mp3Frame {
  bytes: number;
  samples: number;
  rate: number;
  channels: number;
  /** Bytes between the head of the frame and what a program may have written into the first one. */
  side: number;
}

function mp3Frame(b: Uint8Array, at: number): Mp3Frame | undefined {
  const [a = 0, x = 0, y = 0, z = 0] = b.subarray(at, at + 4);
  if (a !== 0xff || (x & 0xe0) !== 0xe0) return undefined;
  const version = (x >> 3) & 3;
  const rate = MP3_RATES[(y >> 2) & 3];
  const kbps = (version === 3 ? MP3_KBPS.first : MP3_KBPS.later)[y >> 4];
  if (version === 1 || ((x >> 1) & 3) !== 1 || !rate || !kbps) return undefined;
  const first = version === 3;
  const hertz = first ? rate : version === 2 ? rate / 2 : rate / 4;
  const mono = z >> 6 === 3;
  return {
    bytes: Math.floor(((first ? 144 : 72) * kbps * 1000) / hertz) + ((y >> 1) & 1),
    samples: first ? 1152 : 576,
    rate: hertz,
    channels: mono ? 1 : 2,
    side: first ? (mono ? 17 : 32) : mono ? 9 : 17,
  };
}

/** Where the sound of an MP3 file begins, behind a title, a cover picture and the like: -1 when it has none, nothing when that is not here yet. */
function mp3Start(b: Uint8Array, complete: boolean): number | undefined {
  let at = 0;
  while (says(b, at, 'ID3') && at + 10 <= b.length) {
    const size = b.subarray(at + 6, at + 10).reduce((n, x) => n * 128 + (x & 127), 0);
    at += 10 + size + ((b[at + 5] ?? 0) & 0x10 ? 10 : 0);
  }
  for (const end = at + 65_536; at < end; at++) {
    if (at + 4 > b.length && !complete) return undefined;
    if (at >= b.length) break;
    const f = mp3Frame(b, at);
    if (!f) continue;
    if (at + f.bytes + 4 > b.length && !complete) return undefined;
    if (at + f.bytes >= b.length || mp3Frame(b, at + f.bytes)) return at;
  }
  return -1;
}

export class Mp3Parts implements SoundParts {
  readonly format = 'mp3';
  /** The bytes with the sound, without a title and a cover picture. */
  from = 0;
  to = 0;
  private head: Mp3Frame | undefined;
  /** Where the frames with sound begin. */
  private readonly frames: number[] = [];
  private samples = 0;
  /** Silence that the packing has put before and behind the sound, and what every decoder adds, in samples. */
  private before = 0;
  private around = 0;
  /** All frames are of one kind, so the place of each is known. */
  private even = true;
  private over = false;

  get rate(): number {
    return this.head?.rate ?? 0;
  }

  get channels(): number {
    return this.head?.channels ?? 0;
  }

  get seconds(): number {
    return this.head ? Math.max(0, this.samples - (this.over ? this.around : this.before)) / this.head.rate : 0;
  }

  read(b: Uint8Array, complete: boolean): void {
    if (!this.head) {
      const from = mp3Start(b, complete);
      if (from === undefined) return;
      this.head = from < 0 ? undefined : mp3Frame(b, from);
      if (!this.head) throw new SoundFileError('This is not an MP3 file, or it is damaged.');
      this.from = from;
      this.to = from + this.note(b, from, this.head);
    }
    const { head } = this;
    // Nine letters are enough to know what is no frame.
    while (this.to < b.length && (complete || this.to + 9 <= b.length)) {
      const f = mp3Frame(b, this.to);
      if (f) {
        if (this.to + f.bytes > b.length && !complete) break;
        // The last frame may be cut off.
        if (this.to + f.bytes > b.length + 1) break;
        this.frames.push(this.to);
        this.even &&= f.rate === head.rate && f.samples === head.samples;
        this.samples += f.samples * (head.rate / f.rate);
        this.to = Math.min(b.length, this.to + f.bytes);
      } else if (says(b, this.to, 'TAG') || says(b, this.to, 'APETAGEX') || says(b, this.to, 'LYRICS')) break;
      else this.to++;
    }
    this.over = complete;
  }

  /** The first frame often holds no sound but says how much silence the packing has put around it. Gives the bytes of such a frame. */
  private note(b: Uint8Array, from: number, head: Mp3Frame): number {
    const at = from + 4 + head.side;
    if (says(b, from + 36, 'VBRI')) return head.bytes;
    if (!says(b, at, 'Xing') && !says(b, at, 'Info')) return 0;
    const flags = b[at + 7] ?? 0;
    const more = at + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    const [p = 0, q = 0, r = 0] = b.subarray(more + 21, more + 24);
    if (b[more]) {
      const delay = p * 16 + (q >> 4);
      this.before = delay + MP3_LATE;
      this.around = delay + Math.max(MP3_LATE, (q & 15) * 256 + r);
    }
    return head.bytes;
  }

  cut(b: Uint8Array, from: number, to: number): Cut {
    const { head, frames, before } = this;
    if (!head || !this.even) throw new SoundFileError('The frames of this MP3 file are of different kinds.');
    const frame = (place: number): number => (place * head.rate + before) / head.samples;
    const last = Math.min(frames.length, Math.ceil(frame(to)));
    let first = Math.min(last - 1, Math.max(0, Math.floor(frame(from))));
    const [wanted, start] = [first, frames[first] ?? 0];
    while (first > 0 && (wanted - first < MP3_LEAD.frames || start - (frames[first] as number) < MP3_LEAD.bytes)) first--;
    return {
      file: b.slice(frames[first], frames[last] ?? this.to),
      begins: (first * head.samples - before) / head.rate,
      ends: (last * head.samples - before) / head.rate,
    };
  }
}

// -- OGG --------------------------------------------------------------------------------------------------------------

/** Seconds that a decoder gets before a part begins. Opus needs them; Vorbis would do with less. */
const OGG_LEAD = 0.3;
/** Seconds that the packets of one part can take at most when they are unpacked. */
const OGG_MOST = 120;

/** Seconds of one Opus packet, from its first two bytes. */
function opusSeconds(first: number, second: number): number {
  const mode = first >> 3;
  const ms = mode < 12 ? [10, 20, 40, 60][mode % 4] : mode < 16 ? [10, 20][mode % 2] : [2.5, 5, 10, 20][mode % 4];
  const frames = [1, 2, 2, second & 63][first & 3] as number;
  return ((ms ?? 20) * frames) / 1000;
}

interface OggPage {
  at: number;
  /** The sample at which the last packet ends that ends in this page or before it. */
  ends: number;
  /** Seconds that everything up to the end of this page can take at most when it is unpacked. */
  most: number;
}

export class OggParts implements SoundParts {
  readonly format = 'ogg';
  codec: 'vorbis' | 'opus' | undefined;
  channels = 0;
  rate = 0;
  /** Seconds that what is in the packets can take at most. */
  most = 0;
  private serial: number | undefined;
  /** Samples at the beginning that are not heard. */
  private skip = 0;
  private longest = 0;
  private packets = 0;
  private whole = 0;
  private begins = true;
  private at = 0;
  /** The first pages say how the others are to be unpacked. They end here. */
  private head = 0;
  private readonly pages: OggPage[] = [];

  private get ends(): number {
    return this.pages.at(-1)?.ends ?? 0;
  }

  get seconds(): number {
    return this.rate ? Math.max(0, this.ends - this.skip) / this.rate : 0;
  }

  read(b: Uint8Array, complete: boolean): void {
    const damaged = 'The OGG file is damaged.';
    const v = view(b);
    while (this.at < b.length) {
      const { at } = this;
      const here = at + 27 <= b.length && at + 27 + (b[at + 26] as number) <= b.length;
      if (!here && !complete) break;
      if (!here || !says(b, at, 'OggS')) {
        // What was cut off at the end is not heard; anything else there does not belong to the file.
        if (this.packets > 2) break;
        throw new SoundFileError(damaged);
      }
      const lengths = b.subarray(at + 27, at + 27 + (b[at + 26] as number));
      const end = at + 27 + lengths.length + lengths.reduce((n, x) => n + x, 0);
      if (end > b.length) break;
      const own = v.getUint32(at + 14, true);
      if (this.serial !== undefined && own !== this.serial) throw new SoundFileError('The OGG file holds more than one piece of sound. Save it as one.');
      this.serial = own;
      let from = at + 27 + lengths.length;
      for (const length of lengths) {
        if (this.begins && length > 0) {
          if (this.packets === 0) this.identify(b, from);
          else this.most += this.codec === 'opus' ? opusSeconds(b[from] as number, b[from + 1] ?? 0) : this.longest / 2 / this.rate;
          this.packets++;
        }
        this.begins = length < 255;
        if (this.begins) this.whole++;
        from += length;
      }
      if (!this.head) {
        if (this.whole >= (this.codec === 'opus' ? 2 : 3)) this.head = end;
      } else {
        // The place in the sound at the end of this page; -1 when nothing ends in it.
        const high = v.getInt32(at + 10, true);
        const place = high >= 0 ? high * 2 ** 32 + v.getUint32(at + 6, true) : 0;
        this.pages.push({ at, ends: Math.max(this.ends, place), most: this.most });
      }
      this.at = end;
    }
    if (complete && !this.codec) throw new SoundFileError(damaged);
    // Many short packets make the second number larger than it is, but not by this much.
    if (this.most > 3 * Math.max(this.seconds, MAX_FILE_SECONDS))
      throw new SoundFileError(`The OGG file unpacks to more than ${MAX_FILE_SECONDS / 60} minutes.`);
  }

  private identify(b: Uint8Array, from: number): void {
    const v = view(b);
    if (says(b, from, 'OpusHead')) {
      this.codec = 'opus';
      this.channels = b[from + 9] ?? 0;
      this.rate = 48_000;
      this.skip = from + 12 <= b.length ? v.getUint16(from + 10, true) : 0;
    } else if (says(b, from + 1, 'vorbis') && b[from] === 1 && from + 30 <= b.length) {
      this.codec = 'vorbis';
      this.channels = b[from + 11] ?? 0;
      this.rate = v.getUint32(from + 12, true);
      this.longest = 2 ** ((b[from + 28] as number) >> 4);
    } else throw new SoundFileError('This OGG file holds something else than Vorbis or Opus sound.');
    if (this.channels < 1 || this.channels > 8 || this.rate < 8000 || this.rate > 192_000) throw new SoundFileError('The OGG file is damaged.');
  }

  cut(b: Uint8Array, from: number, to: number): Cut {
    const { pages, rate, skip } = this;
    const sample = (place: number): number => place * rate + skip;
    const start = sample(from - OGG_LEAD);
    // The page behind the last one that ends before the part begins.
    let first = 0;
    while (first + 1 < pages.length && (pages[first] as OggPage).ends <= start) first++;
    let last = first;
    while (last + 1 < pages.length && (pages[last] as OggPage).ends < sample(to)) last++;
    const [page, before] = [pages[last], pages[first - 1]];
    if (!page || page.most - (before?.most ?? 0) > OGG_MOST) throw new SoundFileError('A page of this OGG file holds too much.');
    const file = joined(b.subarray(0, this.head), b.subarray(pages[first]?.at, pages[last + 1]?.at ?? this.at));
    const ends = (page.ends - skip) / rate;
    return first === 0 ? { file, begins: 0, ends } : { file, ends };
  }
}

// -- All of them --------------------------------------------------------------------------------------------------------

/** What kind of sound file this is, by its first bytes. */
export function soundFormat(b: Uint8Array): SoundFormat | undefined {
  if (says(b, 0, 'RIFF') && says(b, 8, 'WAVE')) return 'wav';
  if (says(b, 0, 'OggS')) return 'ogg';
  return says(b, 0, 'ID3') || mp3Frame(b, 0) ? 'mp3' : undefined;
}

/** Twelve bytes are enough to know the format. */
export const FORMAT_BYTES = 12;

/** Reads a sound file, whose first bytes are here. */
export function partsOf(b: Uint8Array): SoundParts {
  const format = soundFormat(b);
  if (!format) throw new SoundFileError('This is not a WAV, MP3 or OGG file.');
  return format === 'wav' ? new WavParts() : format === 'mp3' ? new Mp3Parts() : new OggParts();
}
