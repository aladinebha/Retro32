/**
 * The instrument that makes sounds from recipes (`tone` and `tune` of a sound asset, see `@retro32/protocol/sound`): simple waves with a beginning and
 * an end, as the consoles of the time had them, a plucked string, and noise. It is plain arithmetic without Web Audio, so a tool or a test hears the
 * same as the page. The core knows how long a sound is (`project/sounds.rs`); the lengths here are the same.
 */
import {
  type Instrument,
  LAYER_DEFAULTS,
  notesOf,
  type SoundAsset,
  stepSeconds,
  stepsOf,
  type Tone,
  type ToneLayer,
  type Tune,
  tuneSeconds,
} from '@retro32/protocol/sound';

/** Samples a second of everything that is made here. */
export const SOUND_RATE = 32_000;
/** The pitch of filters and vibrato is worked out anew after so many samples. */
const BLOCK = 16;
/** Seconds in which a string that still sounds is damped at its end. */
const DAMP = 0.02;

/** How a note differs from the tone as it was made. */
export interface Played {
  /** Higher by so many semitones. Noise stays as it is: a flute breathes in the same way on every note. */
  semitones?: number;
  /** For an instrument with `sustain`: seconds that the note is held. */
  held?: number | undefined;
}

/** Numbers from -1 to 1 that are the same in every run. */
function noise(seed: number): () => number {
  let s = (seed * 0x9e37_79b9) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x8000_0000 - 1;
  };
}

/** Rounds the corner of a wave that jumps, `at` of a turn after the jump, so that it does not whistle. */
function corner(at: number, turn: number): number {
  if (at < turn) {
    const t = at / turn;
    return t + t - t * t - 1;
  }
  if (at > 1 - turn) {
    const t = (at - 1) / turn;
    return t * t + t + t + 1;
  }
  return 0;
}

/** Lets what is lower than a pitch through, or what is higher: 12 dB an octave. */
class Filter {
  private a = 0;
  private b = 0;
  private g = 0;
  private d = 0;
  private readonly highPass: boolean;
  constructor(highPass: boolean) {
    this.highPass = highPass;
  }
  tune(hertz: number): void {
    this.g = Math.tan((Math.PI * Math.min(hertz, SOUND_RATE * 0.49)) / SOUND_RATE);
    this.d = 1 / (1 + this.g * (this.g + Math.SQRT2));
  }
  run(x: number): number {
    const high = (x - (this.g + Math.SQRT2) * this.a - this.b) * this.d;
    const band = this.g * high + this.a;
    const low = this.g * band + this.b;
    this.a = this.g * high + band;
    this.b = this.g * band + low;
    return this.highPass ? high : low;
  }
}

/** A plucked string: a burst of noise that runs around a loop and gets softer with every turn. */
class PluckedString {
  private readonly line: Float32Array;
  private at = 0;
  private readonly ring: number;
  constructor(lowest: number, ring: number, random: () => number) {
    // Room for the longest turn, and the two samples behind it.
    const size = Math.ceil(SOUND_RATE / lowest) + 3;
    this.line = new Float32Array(size);
    this.ring = ring;
    let last = 0;
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const r = random();
      this.line[i] = (r + last) / 2;
      last = r;
      sum += this.line[i] as number;
    }
    for (let i = 0; i < size; i++) this.line[i] = (this.line[i] as number) - sum / size;
  }
  run(hertz: number): number {
    const { line } = this;
    const turn = SOUND_RATE / hertz;
    // The mean of two neighbours is half a sample late.
    const back = turn - 0.5;
    const whole = Math.floor(back);
    const part = back - whole;
    const read = (n: number): number => line[(this.at - n + 2 * line.length) % line.length] as number;
    const a = read(whole) * (1 - part) + read(whole + 1) * part;
    const b = read(whole + 1) * (1 - part) + read(whole + 2) * part;
    const softer = 10 ** ((-3 * turn) / (SOUND_RATE * this.ring));
    const v = ((a + b) / 2) * softer;
    line[this.at] = v;
    this.at = (this.at + 1) % line.length;
    return v;
  }
}

function addLayer(out: Float32Array, l: ToneLayer, seed: number, played: Played, sustain: boolean): void {
  const at = l.at ?? LAYER_DEFAULTS.at;
  const attack = l.attack ?? LAYER_DEFAULTS.attack;
  const fall = l.fall ?? LAYER_DEFAULTS.fall;
  const hold = sustain && played.held !== undefined ? Math.max(0, played.held - at - attack) : (l.hold ?? LAYER_DEFAULTS.hold);
  const volume = l.volume ?? LAYER_DEFAULTS.volume;
  const duty = l.duty ?? LAYER_DEFAULTS.duty;
  const length = attack + hold + fall;
  const samples = Math.round(length * SOUND_RATE);
  if (samples === 0) return;
  const start = Math.round(at * SOUND_RATE);

  const higher = l.wave === 'noise' ? 1 : 2 ** ((played.semitones ?? 0) / 12);
  const top = SOUND_RATE / 2;
  const from = Math.min(top, Math.max(1, (l.from ?? LAYER_DEFAULTS.from) * higher));
  const to = Math.min(top, Math.max(1, l.to === undefined ? from : l.to * higher));
  const glide = (to / from) ** (1 / samples);
  const [shakes, depth] = l.vibrato ?? [0, 0];

  const random = noise(seed);
  const low = l.low === undefined && l.lowTo === undefined ? undefined : new Filter(false);
  const lowFrom = l.low ?? top;
  const lowTo = l.lowTo ?? lowFrom;
  const high = l.high === undefined ? undefined : new Filter(true);
  high?.tune(l.high ?? 10);
  const string = l.wave === 'string' ? new PluckedString(Math.min(from, to) * 2 ** (-(depth ?? 0) / 12), Math.max(0.01, hold + fall), random) : undefined;

  let pitch = from;
  let bend = 1;
  let phase = 0;
  let before = 0;
  let after = random();
  for (let i = 0; i < samples; i++) {
    const t = i / SOUND_RATE;
    if (i % BLOCK === 0) {
      if (depth) bend = 2 ** ((depth * Math.sin(2 * Math.PI * (shakes ?? 0) * t)) / 12);
      low?.tune(lowFrom * (lowTo / lowFrom) ** (i / samples));
    }
    const hertz = Math.min(top, pitch * bend);
    pitch *= glide;
    const turn = hertz / SOUND_RATE;
    let v: number;
    switch (l.wave) {
      case 'sine':
        v = Math.sin(2 * Math.PI * phase);
        break;
      case 'triangle':
        // It begins at 0, like the sine.
        v = 1 - 4 * Math.abs(((phase + 0.25) % 1) - 0.5);
        break;
      case 'saw':
        v = 2 * phase - 1 - corner(phase, turn);
        break;
      case 'square':
        v = (phase < duty ? 1 : -1) + corner(phase, turn) - corner((phase + 1 - duty) % 1, turn) - (2 * duty - 1);
        break;
      case 'string':
        v = (string as PluckedString).run(hertz);
        break;
      case 'noise':
        v = before + (after - before) * phase;
        break;
    }
    phase += turn;
    if (phase >= 1) {
      phase -= Math.floor(phase);
      before = after;
      after = random();
    }
    if (low) v = low.run(v);
    if (high) v = high.run(v);

    let loud = t < attack ? t / attack : 1;
    if (string) loud = Math.min(loud, (length - t) / DAMP, 1);
    else if (t > attack + hold) {
      const rest = Math.max(0, (length - t) / fall);
      loud = rest * rest;
    }
    const n = start + i;
    if (n < out.length) out[n] = (out[n] as number) + v * loud * volume;
  }
}

/** The loudest sample. */
export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  return peak;
}

/** Makes it softer as a whole when it is louder than a loudspeaker can be. */
function fit(channels: readonly Float32Array[]): void {
  const peak = Math.max(...channels.map(peakOf));
  if (peak <= 1) return;
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] = (c[i] as number) / peak;
}

/** Makes a tone, or one note of an instrument. */
export function renderTone(tone: Instrument, played: Played = {}): Float32Array {
  const sustain = tone.sustain === true;
  const seconds = Math.max(
    ...tone.layers.map((l) => {
      const at = l.at ?? LAYER_DEFAULTS.at;
      const attack = l.attack ?? LAYER_DEFAULTS.attack;
      const hold = sustain && played.held !== undefined ? Math.max(0, played.held - at - attack) : (l.hold ?? LAYER_DEFAULTS.hold);
      return at + attack + hold + (l.fall ?? LAYER_DEFAULTS.fall);
    }),
  );
  const out = new Float32Array(Math.max(1, Math.ceil(seconds * SOUND_RATE)));
  tone.layers.forEach((l, i) => void addLayer(out, l, i + 1, played, sustain));
  coarsen(out, tone);
  fit([out]);
  return out;
}

/** Fewer samples a second and fewer steps of loudness, as in the memory of an old console. */
function coarsen(out: Float32Array, { rate = SOUND_RATE, bits = 16 }: Pick<Tone, 'rate' | 'bits'>): void {
  if (rate < SOUND_RATE) {
    let kept = 0;
    let next = 0;
    for (let i = 0; i < out.length; i++) {
      if (i >= next) {
        kept = out[i] as number;
        next += SOUND_RATE / rate;
      }
      out[i] = kept;
    }
  }
  if (bits < 16) {
    const steps = 2 ** (bits - 1);
    for (let i = 0; i < out.length; i++) out[i] = Math.round((out[i] as number) * steps) / steps;
  }
}

/**
 * Makes a tune, left and right. It stops after every note, so that a page can do something else in between: `finish` runs it to its end at once.
 * What still sounds at the end of a tune that loops goes on at `loopFrom`; otherwise it is cut off, as the tune is over.
 */
export function* renderTune(tune: Tune, loopFrom?: number): Generator<void, [Float32Array, Float32Array]> {
  const length = Math.max(1, Math.round(tuneSeconds(tune) * SOUND_RATE));
  const step = stepSeconds(tune) * SOUND_RATE;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const wrap = loopFrom === undefined ? 0 : length - Math.min(length - 1, Math.round(loopFrom * SOUND_RATE));
  const made = new Map<string, Float32Array>();
  const tracks = tune.tracks.map((track) => ({ ...track, words: stepsOf(track.notes) }));
  const steps = Math.max(...tracks.map((t) => t.words.length));

  for (const { instrument, words, volume = 1, pan = 0 } of tracks) {
    const tone = tune.instruments[instrument];
    if (!tone || words.length === 0) continue;
    const toLeft = Math.cos(((pan + 1) * Math.PI) / 4) * volume;
    const toRight = Math.sin(((pan + 1) * Math.PI) / 4) * volume;
    for (let i = 0; i < steps; i++) {
      const notes = notesOf(words[i % words.length] as string) ?? [];
      if (notes.length === 0) continue;
      let held = 1;
      while (i + held < steps && words[(i + held) % words.length] === '-') held++;
      const from = Math.round((i + (i % 2) * (tune.swing ?? 0)) * step);
      for (const { pitch = 0, loudness } of notes) {
        const key = `${instrument} ${pitch}${tone.sustain ? ` ${held}` : ''}`;
        let sound = made.get(key);
        if (!sound) {
          sound = renderTone(tone, { semitones: pitch, held: (held * step) / SOUND_RATE });
          made.set(key, sound);
        }
        const l = toLeft * loudness;
        const r = toRight * loudness;
        let n = from;
        for (const v of sound) {
          if (n >= length) {
            if (wrap === 0) break;
            n -= wrap;
          }
          left[n] = (left[n] as number) + v * l;
          right[n] = (right[n] as number) + v * r;
          n++;
        }
        yield;
      }
    }
  }
  fit([left, right]);
  return [left, right];
}

/** Runs work that stops now and then to its end. */
export function finish<T>(work: Generator<void, T>): T {
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
  }
}

/** Makes the sound of an asset that has a recipe: one channel for a tone, two for a tune. Nothing for a file. */
export function* renderRecipe(a: Pick<SoundAsset, 'tone' | 'tune' | 'group' | 'loop' | 'loopFrom'>, looping: boolean): Generator<void, Float32Array[]> {
  if (a.tone) return [renderTone(a.tone)];
  if (a.tune) return yield* renderTune(a.tune, looping ? (a.loopFrom ?? 0) : undefined);
  return [];
}
