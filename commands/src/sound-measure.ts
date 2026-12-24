/**
 * What a sound is like, in numbers, for somebody who cannot listen to it: how loud it is and how high, piece by piece.
 */

export interface SoundPart {
  /** Seconds from the beginning. */
  at: number;
  /** Decibels below the loudest that a loudspeaker can do: 0 is as loud as it gets, -60 is next to nothing. */
  loudness: number;
  /** The strongest pitch in Hertz; nothing for noise and silence. */
  pitch?: number;
  /** Where the middle of what is heard lies, in Hertz: low is dull, high is bright. */
  brightness?: number;
}

export interface SoundMeasure {
  /** The loudest sample, 0 to 1. */
  peak: number;
  /** The loudness of the loudest half second, in decibels. */
  loudness: number;
  parts: SoundPart[];
}

const SILENT = -90;
const WINDOW = 4096;

const decibels = (power: number): number => (power <= 0 ? SILENT : Math.max(SILENT, Math.round(100 * Math.log10(power)) / 10));

/** The strength of each pitch in a piece of a sound: `WINDOW / 2` steps of `rate / WINDOW` Hertz. */
function spectrum(samples: Float32Array): Float32Array {
  const re = new Float32Array(WINDOW);
  const im = new Float32Array(WINDOW);
  const bits = Math.log2(WINDOW);
  for (let i = 0; i < WINDOW; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    // A window that is as long as the piece, so that a short sound is not smeared by the silence behind it.
    const n = Math.min(WINDOW, samples.length);
    re[r] = i < n ? (samples[i] as number) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n)) : 0;
  }
  for (let size = 2; size <= WINDOW; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((-2 * Math.PI * k) / size);
      const s = Math.sin((-2 * Math.PI * k) / size);
      for (let a = k; a < WINDOW; a += size) {
        const b = a + half;
        const x = (re[b] as number) * c - (im[b] as number) * s;
        const y = (re[b] as number) * s + (im[b] as number) * c;
        re[b] = (re[a] as number) - x;
        im[b] = (im[a] as number) - y;
        re[a] = (re[a] as number) + x;
        im[a] = (im[a] as number) + y;
      }
    }
  }
  const out = new Float32Array(WINDOW / 2);
  for (let i = 0; i < out.length; i++) out[i] = (re[i] as number) ** 2 + (im[i] as number) ** 2;
  return out;
}

/** The strongest pitch and the middle of a piece. */
function colour(samples: Float32Array, rate: number): { pitch?: number; brightness?: number } {
  const power = spectrum(samples);
  let sum = 0;
  let middle = 0;
  let top = 1;
  for (let i = 1; i < power.length - 1; i++) {
    const p = power[i] as number;
    sum += p;
    middle += p * i;
    if (p > (power[top] as number)) top = i;
  }
  if (!(sum > 0)) return {};
  const step = rate / WINDOW;
  const [a, b, c] = [top - 1, top, top + 1].map((i) => Math.log((power[i] as number) + 1e-30)) as [number, number, number];
  const between = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
  // Noise has no pitch: what is around the strongest one is a small part of all there is.
  let near = 0;
  const reach = Math.max(4, Math.ceil(WINDOW / Math.min(WINDOW, samples.length)) * 2);
  for (let i = Math.max(1, top - reach); i <= Math.min(power.length - 1, top + reach); i++) near += power[i] as number;
  return { ...(near > sum * 0.25 ? { pitch: Math.round((top + between) * step) } : {}), brightness: Math.round((middle / sum) * step) };
}

/** Measures a sound in `count` pieces of the same length. */
export function measureSound(channels: readonly Float32Array[], rate: number, count = 8): SoundMeasure {
  const length = channels[0]?.length ?? 0;
  const mono = new Float32Array(length);
  let peak = 0;
  // Two sides that play the same are as loud as one.
  const power = new Float64Array(length + 1);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    let square = 0;
    for (const c of channels) {
      const v = c[i] as number;
      peak = Math.max(peak, Math.abs(v));
      sum += v;
      square += v * v;
    }
    mono[i] = sum / channels.length;
    power[i + 1] = (power[i] as number) + square / channels.length;
  }
  const mean = (from: number, to: number): number => (to > from ? ((power[to] as number) - (power[from] as number)) / (to - from) : 0);
  // A sine as loud as it can be is 0.
  const loud = (from: number, to: number): number => decibels(2 * mean(from, to));
  const half = Math.min(length, Math.round(rate / 2));
  let loudest = SILENT;
  for (let from = 0; from + half <= length; from += Math.max(1, Math.round(rate / 20))) loudest = Math.max(loudest, loud(from, from + half));
  const all = Math.min(count, Math.max(1, Math.floor(length / 64)));
  const parts = Array.from({ length: all }, (_, i) => {
    const from = Math.floor((i * length) / all);
    const to = Math.floor(((i + 1) * length) / all);
    const loudness = loud(from, to);
    // The pitch of its loudest moment and not of its middle: a note may have gone by then.
    const width = Math.min(WINDOW, to - from);
    let best = from;
    for (let at = from; at + width <= to; at += Math.max(1, width >> 1)) if (mean(at, at + width) > mean(best, best + width)) best = at;
    return { at: Math.round((1000 * from) / rate) / 1000, loudness, ...(loudness > -60 ? colour(mono.subarray(best, best + width), rate) : {}) };
  });
  return { peak: Math.round(peak * 1000) / 1000, loudness: loudest, parts };
}
