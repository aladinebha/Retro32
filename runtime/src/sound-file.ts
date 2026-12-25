/**
 * Sound files of a project: what a WAV, MP3 or OGG file says about itself (how long it is, above all: the engine never sees the file), and how one is
 * made smaller before it goes into a project. Nothing here decodes MP3 or OGG; the browser does that when the sound is needed.
 */
import { MAX_SOUND_FILE_BYTES } from '@retro32/protocol/limits';
import { MAX_FILE_SECONDS } from '@retro32/protocol/sound';
import { Mp3Parts, partsOf, SoundFileError, type SoundFormat, WavParts } from './sound-parts.ts';
import { SOUND_RATE } from './synth.ts';

export { SoundFileError, type SoundFormat, soundFormat } from './sound-parts.ts';

export interface SoundFileInfo {
  format: SoundFormat;
  seconds: number;
  channels: number;
  /** Samples a second. */
  rate: number;
  /** What an OGG file is packed with. */
  codec?: 'vorbis' | 'opus';
}

// -- WAV --------------------------------------------------------------------------------------------------------------

/** The samples of a WAV file, one list for the left ear and, unless it has only one channel, one for the right. */
export function decodeWav(b: Uint8Array): { rate: number; channels: Float32Array[] } {
  const parts = new WavParts();
  parts.read(b, true);
  const { kind, bits, channels, rate, from } = parts;
  const v = new DataView(b.buffer, b.byteOffset + from, parts.to - from);
  const width = bits / 8;
  const frames = Math.floor(v.byteLength / (width * channels));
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
  const v = new DataView(out.buffer);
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

// -- All of them --------------------------------------------------------------------------------------------------------

/** Reads what a sound file says and checks that it can be a sound of a project. Throws a `SoundFileError` with a sentence. */
export function soundFileInfo(b: Uint8Array): SoundFileInfo {
  const parts = partsOf(b);
  parts.read(b, true);
  const { format, seconds, channels, rate, codec } = parts;
  if (!(seconds >= 0.01)) throw new SoundFileError('There is no sound in the file.');
  if (seconds > MAX_FILE_SECONDS)
    throw new SoundFileError(`A sound may take ${MAX_FILE_SECONDS / 60} minutes at most, and this one takes ${Math.ceil(seconds / 60)}.`);
  return { format, seconds, channels: format === 'wav' ? Math.min(2, channels) : channels, rate, ...(codec ? { codec } : {}) };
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
    const parts = new Mp3Parts();
    parts.read(b, true);
    bytes = b.slice(parts.from, parts.to);
  }
  if (bytes.length > MAX_SOUND_FILE_BYTES) {
    const mb = (n: number): string => (n / (1024 * 1024)).toFixed(1);
    throw new SoundFileError(
      `A sound file may have ${mb(MAX_SOUND_FILE_BYTES)} MB, and this one has ${mb(bytes.length)}.${info.format === 'wav' ? ' Save it as MP3 or OGG.' : ''}`,
    );
  }
  return { bytes, info: info.format === 'wav' ? soundFileInfo(bytes) : info };
}
