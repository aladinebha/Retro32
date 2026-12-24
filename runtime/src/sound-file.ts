/**
 * Sound files of a project: what a WAV, MP3 or OGG file says about itself (how long it is, above all: the engine never sees the file), and how one is
 * made smaller before it goes into a project. Nothing here decodes MP3 or OGG; the browser does that when the sound is needed.
 *
 * A small file can hold hours of silence, so a file is measured from what is in it and not from what it says about its length.
 */
import { MAX_SOUND_FILE_BYTES } from '@retro32/protocol/limits';
import { MAX_FILE_SECONDS } from '@retro32/protocol/sound';
import { SOUND_RATE } from './synth.ts';

export type SoundFormat = 'wav' | 'mp3' | 'ogg';

export interface SoundFileInfo {
  format: SoundFormat;
  seconds: number;
  channels: number;
  /** Samples a second. */
  rate: number;
  /** What an OGG file is packed with. */
  codec?: 'vorbis' | 'opus';
}

/** What is wrong with a sound file, in a sentence. */
export class SoundFileError extends Error {
  override name = 'SoundFileError';
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
const says = (b: Uint8Array, at: number, word: string): boolean => [...word].every((c, i) => b[at + i] === c.charCodeAt(0));

// -- WAV --------------------------------------------------------------------------------------------------------------

interface WavParts {
  /** 1 whole numbers, 3 fractions. */
  kind: number;
  channels: number;
  rate: number;
  bits: number;
  data: Uint8Array;
}

function wavParts(b: Uint8Array): WavParts {
  const v = view(b);
  let format: Omit<WavParts, 'data'> | undefined;
  for (let at = 12; at + 8 <= b.length; ) {
    const size = v.getUint32(at + 4, true);
    const from = at + 8;
    if (says(b, at, 'fmt ') && size >= 16 && from + 16 <= b.length) {
      const tag = v.getUint16(from, true);
      const kind = tag === 0xfffe && size >= 26 && from + 26 <= b.length ? v.getUint16(from + 24, true) : tag;
      format = { kind, channels: v.getUint16(from + 2, true), rate: v.getUint32(from + 4, true), bits: v.getUint16(from + 14, true) };
    } else if (says(b, at, 'data')) {
      if (!format) throw new SoundFileError('The WAV file does not say what is in it.');
      const { kind, bits, channels, rate } = format;
      if (!(kind === 1 && [8, 16, 24, 32].includes(bits)) && !(kind === 3 && [32, 64].includes(bits)))
        throw new SoundFileError('This kind of WAV file cannot be read. Save it with 16 bits (PCM).');
      if (channels < 1 || channels > 8 || rate < 1000 || rate > 384_000) throw new SoundFileError('The WAV file is damaged.');
      // A program that was interrupted has not written the size.
      return { ...format, data: b.subarray(from, Math.min(b.length, from + size)) };
    }
    at = from + size + (size % 2);
  }
  throw new SoundFileError('There is no sound in the WAV file.');
}

/** The samples of a WAV file, one list for the left ear and, unless it has only one channel, one for the right. */
export function decodeWav(b: Uint8Array): { rate: number; channels: Float32Array[] } {
  const { kind, bits, channels, rate, data } = wavParts(b);
  const v = view(data);
  const width = bits / 8;
  const frames = Math.floor(data.length / (width * channels));
  const read = (at: number): number => {
    if (kind === 3) return bits === 32 ? v.getFloat32(at, true) : v.getFloat64(at, true);
    if (bits === 8) return (v.getUint8(at) - 128) / 128;
    if (bits === 16) return v.getInt16(at, true) / 0x8000;
    if (bits === 24) return (v.getUint16(at, true) | (v.getInt8(at + 2) << 16)) / 0x80_0000;
    return v.getInt32(at, true) / 0x8000_0000;
  };
  const out = Array.from({ length: Math.min(2, channels) }, () => new Float32Array(frames));
  out.forEach((samples, c) => {
    for (let i = 0; i < frames; i++) {
      const x = read((i * channels + c) * width);
      samples[i] = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
    }
  });
  return { rate, channels: out };
}

/** A WAV file with 16 bits. */
export function encodeWav(channels: readonly Float32Array[], rate: number): Uint8Array {
  const frames = channels[0]?.length ?? 0;
  const size = frames * channels.length * 2;
  const out = new Uint8Array(44 + size);
  const v = view(out);
  const write = (at: number, word: string): void => [...word].forEach((c, i) => void v.setUint8(at + i, c.charCodeAt(0)));
  write(0, 'RIFF');
  v.setUint32(4, 36 + size, true);
  write(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels.length, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels.length * 2, true);
  v.setUint16(32, channels.length * 2, true);
  v.setUint16(34, 16, true);
  write(36, 'data');
  v.setUint32(40, size, true);
  let at = 44;
  for (let i = 0; i < frames; i++)
    for (const c of channels) {
      v.setInt16(at, Math.max(-0x8000, Math.min(0x7fff, Math.round((c[i] as number) * 0x8000))), true);
      at += 2;
    }
  return out;
}

/** Zero crossings of the curve on each side that a sample is spread with: more is sharper. */
const SPREAD = 12;

/** The same sound with fewer samples a second. What is too high for them is taken out first. */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples;
  let [a, b] = [from, to];
  while (b > 0) [a, b] = [b, a % b];
  // Every `turns` samples the new ones lie between the old ones in the same way again.
  const turns = to / a;
  const cut = Math.min(1, to / from) * 0.95;
  const reach = Math.ceil(SPREAD / cut);
  const width = 2 * reach;
  const weights = new Float32Array(turns * width);
  for (let t = 0; t < turns; t++) {
    const part = ((t * from) / to) % 1;
    const row = weights.subarray(t * width, (t + 1) * width);
    let all = 0;
    for (let k = 0; k < width; k++) {
      const x = k - reach + 1 - part;
      const y = Math.PI * x * cut;
      row[k] = (y === 0 ? 1 : Math.sin(y) / y) * (0.5 + 0.5 * Math.cos((Math.PI * x) / (reach + 1)));
      all += row[k] as number;
    }
    for (let k = 0; k < width; k++) row[k] = (row[k] as number) / all;
  }
  const out = new Float32Array(Math.max(1, Math.round((samples.length * to) / from)));
  for (let i = 0; i < out.length; i++) {
    const first = Math.floor((i * from) / to) - reach + 1;
    const row = (i % turns) * width;
    let sum = 0;
    for (let k = Math.max(0, -first); k < width && first + k < samples.length; k++) sum += (samples[first + k] as number) * (weights[row + k] as number);
    out[i] = sum;
  }
  return out;
}

// -- MP3 --------------------------------------------------------------------------------------------------------------

const MP3_RATES = [44_100, 48_000, 32_000];
const MP3_KBPS = {
  first: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  later: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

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

/** Where the sound of an MP3 file begins: behind a title, a cover picture and the like. */
function mp3Start(b: Uint8Array): number {
  let at = 0;
  while (says(b, at, 'ID3') && at + 10 <= b.length) {
    const size = b.subarray(at + 6, at + 10).reduce((n, x) => n * 128 + (x & 127), 0);
    at += 10 + size + ((b[at + 5] ?? 0) & 0x10 ? 10 : 0);
  }
  for (const end = Math.min(b.length, at + 65_536); at < end; at++) {
    const f = mp3Frame(b, at);
    if (f && (at + f.bytes >= b.length || mp3Frame(b, at + f.bytes))) return at;
  }
  return -1;
}

function mp3Parts(b: Uint8Array): { info: SoundFileInfo; from: number; to: number } {
  const from = mp3Start(b);
  const head = from < 0 ? undefined : mp3Frame(b, from);
  if (!head) throw new SoundFileError('This is not an MP3 file, or it is damaged.');
  let samples = 0;
  let at = from;
  let to = from;
  while (at < b.length) {
    const f = mp3Frame(b, at);
    if (f) {
      // The last frame may be cut off.
      if (at + f.bytes > b.length + 1) break;
      samples += f.samples * (head.rate / f.rate);
      at += f.bytes;
      to = Math.min(b.length, at);
    } else if (says(b, at, 'TAG') || says(b, at, 'APETAGEX') || says(b, at, 'LYRICS')) break;
    else at++;
  }
  // The first frame often holds no sound but says how much silence the packing has put around it.
  const tag = from + 4 + head.side;
  if (says(b, tag, 'Xing') || says(b, tag, 'Info')) {
    samples -= head.samples;
    const flags = b[tag + 7] ?? 0;
    const more = tag + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    const [p = 0, q = 0, r = 0] = b.subarray(more + 21, more + 24);
    if (b[more]) samples -= p * 16 + (q >> 4) + (q & 15) * 256 + r;
  }
  return { info: { format: 'mp3', seconds: Math.max(0, samples) / head.rate, channels: head.channels, rate: head.rate }, from, to };
}

// -- OGG --------------------------------------------------------------------------------------------------------------

/** Seconds of one Opus packet, from its first two bytes. */
function opusSeconds(first: number, second: number): number {
  const mode = first >> 3;
  const ms = mode < 12 ? [10, 20, 40, 60][mode % 4] : mode < 16 ? [10, 20][mode % 2] : [2.5, 5, 10, 20][mode % 4];
  const frames = [1, 2, 2, second & 63][first & 3] as number;
  return ((ms ?? 20) * frames) / 1000;
}

function oggInfo(b: Uint8Array): SoundFileInfo {
  const v = view(b);
  const damaged = 'The OGG file is damaged.';
  let serial: number | undefined;
  let codec: 'vorbis' | 'opus' | undefined;
  let channels = 0;
  let rate = 0;
  let skip = 0;
  let longest = 0;
  let end = 0;
  /** Seconds that what is in the packets can take at most. */
  let most = 0;
  let packets = 0;
  let begins = true;
  for (let at = 0; at < b.length; ) {
    if (!says(b, at, 'OggS') || at + 27 > b.length) {
      // What was cut off at the end is not heard; anything else there does not belong to the file.
      if (packets > 2) break;
      throw new SoundFileError(damaged);
    }
    const own = v.getUint32(at + 14, true);
    if (serial !== undefined && own !== serial) throw new SoundFileError('The OGG file holds more than one piece of sound. Save it as one.');
    serial = own;
    const lengths = b.subarray(at + 27, at + 27 + (b[at + 26] as number));
    let from = at + 27 + lengths.length;
    for (const length of lengths) {
      if (begins && length > 0) {
        if (packets === 0) {
          if (says(b, from, 'OpusHead')) {
            [codec, channels, rate, skip] = ['opus', b[from + 9] ?? 0, 48_000, from + 12 <= b.length ? v.getUint16(from + 10, true) : 0];
          } else if (says(b, from + 1, 'vorbis') && b[from] === 1 && from + 30 <= b.length) {
            [codec, channels, rate, longest] = ['vorbis', b[from + 11] ?? 0, v.getUint32(from + 12, true), 2 ** ((b[from + 28] as number) >> 4)];
          } else throw new SoundFileError('This OGG file holds something else than Vorbis or Opus sound.');
          if (channels < 1 || channels > 8 || rate < 8000 || rate > 192_000) throw new SoundFileError(damaged);
        } else most += codec === 'opus' ? opusSeconds(b[from] as number, b[from + 1] ?? 0) : longest / 2 / rate;
        packets++;
      }
      begins = length < 255;
      from += length;
    }
    // The place in the sound at the end of this page; -1 when nothing ends in it.
    const high = v.getInt32(at + 10, true);
    if (high >= 0) end = Math.max(end, high * 2 ** 32 + v.getUint32(at + 6, true));
    at = from;
  }
  if (!codec) throw new SoundFileError(damaged);
  const seconds = Math.max(0, end - skip) / rate;
  // Many short packets make the second number larger than it is, but not by this much.
  if (most > 3 * Math.max(seconds, MAX_FILE_SECONDS)) throw new SoundFileError(`The OGG file unpacks to more than ${MAX_FILE_SECONDS / 60} minutes.`);
  return { format: 'ogg', seconds, channels, rate, codec };
}

// -- All of them --------------------------------------------------------------------------------------------------------

/** What kind of sound file this is, by its first bytes. */
export function soundFormat(b: Uint8Array): SoundFormat | undefined {
  if (says(b, 0, 'RIFF') && says(b, 8, 'WAVE')) return 'wav';
  if (says(b, 0, 'OggS')) return 'ogg';
  return says(b, 0, 'ID3') || mp3Frame(b, 0) ? 'mp3' : undefined;
}

/** Reads what a sound file says and checks that it can be a sound of a project. Throws a `SoundFileError` with a sentence. */
export function soundFileInfo(b: Uint8Array): SoundFileInfo {
  const format = soundFormat(b);
  if (!format) throw new SoundFileError('This is not a WAV, MP3 or OGG file.');
  let info: SoundFileInfo;
  if (format === 'wav') {
    const { channels, rate, bits, data } = wavParts(b);
    info = { format, channels: Math.min(2, channels), rate, seconds: Math.floor(data.length / (channels * (bits / 8))) / rate };
  } else info = format === 'mp3' ? mp3Parts(b).info : oggInfo(b);
  if (!(info.seconds >= 0.01)) throw new SoundFileError('There is no sound in the file.');
  if (info.seconds > MAX_FILE_SECONDS)
    throw new SoundFileError(`A sound may take ${MAX_FILE_SECONDS / 60} minutes at most, and this one takes ${Math.ceil(info.seconds / 60)}.`);
  return info;
}

/**
 * Makes a file ready for a project. A WAV file gets 16 bits, at most the samples a second that the engine plays, and one channel when both are the
 * same; the title, the cover picture and other notes of an MP3 file are taken out. An OGG file stays as it is.
 */
export function prepareSoundFile(b: Uint8Array): { bytes: Uint8Array; info: SoundFileInfo } {
  const info = soundFileInfo(b);
  let bytes = b;
  if (info.format === 'wav') {
    const { rate, channels } = decodeWav(b);
    const [left, right] = channels as [Float32Array, Float32Array | undefined];
    const kept = right && left.some((x, i) => x !== right[i]) ? [left, right] : [left];
    const to = Math.min(rate, SOUND_RATE);
    bytes = encodeWav(
      kept.map((c) => resample(c, rate, to)),
      to,
    );
  } else if (info.format === 'mp3') {
    const { from, to } = mp3Parts(b);
    bytes = b.slice(from, to);
  }
  if (bytes.length > MAX_SOUND_FILE_BYTES) {
    const mb = (n: number): string => (n / (1024 * 1024)).toFixed(1);
    throw new SoundFileError(
      `A sound file may have ${mb(MAX_SOUND_FILE_BYTES)} MB, and this one has ${mb(bytes.length)}.${info.format === 'wav' ? ' Save it as MP3 or OGG.' : ''}`,
    );
  }
  return { bytes, info: info.format === 'wav' ? soundFileInfo(bytes) : info };
}
