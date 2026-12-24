/**
 * Sounds in a project: their types, the notes of a tune, and the checks that the JSON Schema cannot express. The same rules are in the
 * engine's loader (`core/crates/engine/src/project/sounds.rs`); the fixtures run both.
 */

/** What sounds belong to, so that a game can change the loudness of all of them at once. In the order in which the engine counts them. */
export const SOUND_GROUPS = ['effects', 'music', 'ambience', 'voice', 'interface'] as const;
export type SoundGroup = (typeof SOUND_GROUPS)[number];

export const WAVES = ['sine', 'triangle', 'saw', 'square', 'noise', 'string'] as const;
export type Wave = (typeof WAVES)[number];

/** One of the things that sound together in a tone. What is left out has the value of {@link LAYER_DEFAULTS}. */
export interface ToneLayer {
  wave: Wave;
  from?: number;
  to?: number;
  at?: number;
  attack?: number;
  hold?: number;
  fall?: number;
  volume?: number;
  duty?: number;
  vibrato?: number[];
  low?: number;
  lowTo?: number;
  high?: number;
}

export const LAYER_DEFAULTS = { from: 440, at: 0, attack: 0.005, hold: 0, fall: 0.2, volume: 0.5, duty: 0.5 } as const;

/** How a sound is made without a file. */
export interface Tone {
  layers: ToneLayer[];
  bits?: number;
  rate?: number;
}

export interface Instrument extends Tone {
  sustain?: boolean;
}

export interface Track {
  instrument: string;
  volume?: number;
  pan?: number;
  notes: string[];
}

/** A piece of music in notes. */
export interface Tune {
  tempo: number;
  steps?: number;
  swing?: number;
  instruments: Record<string, Instrument>;
  tracks: Track[];
}

/** An asset of the kind `sound`. */
export interface SoundAsset {
  id: string;
  kind: 'sound';
  source: string;
  seconds?: number;
  group?: SoundGroup;
  volume?: number;
  loop?: boolean;
  loopFrom?: number;
  vary?: number;
  tone?: Tone;
  tune?: Tune;
}

export const TONE_SOURCE = 'builtin:tone';
export const TUNE_SOURCE = 'builtin:tune';

const MIN_SECONDS = 0.01;
export const MAX_FILE_SECONDS = 600;
export const MAX_TONE_SECONDS = 30;
export const MAX_TUNE_SECONDS = 300;
const MAX_STEPS = 4096;
/** Notes that sound together in one step of a track. */
const MAX_CHORD = 6;
/** Steps in a beat when the tune does not say. */
const STEPS = 4;

export const loops = (a: Pick<SoundAsset, 'group' | 'loop'>): boolean => a.loop ?? (a.group === 'music' || a.group === 'ambience');

/** Seconds of a layer. */
export const layerSeconds = (l: ToneLayer): number =>
  (l.at ?? LAYER_DEFAULTS.at) + (l.attack ?? LAYER_DEFAULTS.attack) + (l.hold ?? LAYER_DEFAULTS.hold) + (l.fall ?? LAYER_DEFAULTS.fall);

export const toneSeconds = (t: Tone): number => Math.max(...t.layers.map(layerSeconds));

/** Seconds of one step. */
export const stepSeconds = (t: Pick<Tune, 'tempo' | 'steps'>): number => 60 / (t.tempo * (t.steps ?? STEPS));

/** What the words of a track mean: `C4` and the like start a note, `-` holds it, `.` is silence, and `|` is only for the eye. */
export const stepsOf = (lines: readonly string[]): string[] => lines.flatMap((line) => line.split(' ').filter((w) => w !== '' && w !== '|'));

export const tuneSeconds = (t: Tune): number => Math.max(...t.tracks.map((track) => stepsOf(track.notes).length)) * stepSeconds(t);

export interface Note {
  /** Semitones above C4; nothing for a drum, which sounds as it was made. */
  pitch?: number;
  /** 1, or more for `!` and less for `?`. */
  loudness: number;
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Sharp, flat, half sharp and half flat: the last two are for the scales that a piano does not have. */
const SIGNS: Record<string, number> = { '': 0, '#': 1, b: -1, t: 0.5, d: -0.5 };
const NOTE = /^(?:x|([A-G])([#btd]?)([0-8]))([!?]?)$/;

/** Reads one note. */
export function noteOf(word: string): Note | undefined {
  const m = NOTE.exec(word);
  if (!m) return undefined;
  const loudness = m[4] === '!' ? 1.3 : m[4] === '?' ? 0.6 : 1;
  if (m[1] === undefined) return { loudness };
  return { pitch: (LETTERS[m[1]] ?? 0) + (SIGNS[m[2] ?? ''] ?? 0) + (Number(m[3]) - 4) * 12, loudness };
}

/** The notes that a word starts; nothing when it is no word of a track. An empty list for `-` and `.`. */
export function notesOf(word: string): Note[] | undefined {
  if (word === '-' || word === '.') return [];
  const notes = word.split(',').map(noteOf);
  return notes.length <= MAX_CHORD && notes.every((n) => n !== undefined) ? (notes as Note[]) : undefined;
}

/** Seconds of a sound of the project. */
export const soundSeconds = (a: Pick<SoundAsset, 'seconds' | 'tone' | 'tune'>): number =>
  a.tone ? toneSeconds(a.tone) : a.tune ? tuneSeconds(a.tune) : (a.seconds ?? 0);

function checkTune(t: Tune, path: string, errors: string[]): void {
  t.tracks.forEach((track, i) => {
    const at = `${path}/tracks/${i}`;
    if (!Object.hasOwn(t.instruments, track.instrument)) errors.push(`${at}/instrument instrument "${track.instrument}" does not exist`);
    track.notes.forEach((line, k) => {
      const wrong = stepsOf([line]).find((w) => !notesOf(w));
      if (wrong !== undefined) errors.push(`${at}/notes/${k} "${wrong}" is not a note`);
    });
    if (stepsOf(track.notes).length > MAX_STEPS) errors.push(`${at}/notes at most ${MAX_STEPS} steps`);
  });
  const seconds = tuneSeconds(t);
  if (!(seconds >= MIN_SECONDS && seconds <= MAX_TUNE_SECONDS)) errors.push(`${path} must be at most ${MAX_TUNE_SECONDS} seconds long and have a step`);
}

/** What the schema does not say about a sound. */
export function checkSound(a: SoundAsset, path: string, errors: string[]): void {
  for (const [key, of] of [
    ['tone', TONE_SOURCE],
    ['tune', TUNE_SOURCE],
  ] as const)
    if ((a.source === of) !== (a[key] !== undefined)) {
      errors.push(`${path} "source": "${of}" and "${key}" go together`);
      return;
    }
  const file = a.source.startsWith('assets/');
  if (file && a.seconds === undefined) errors.push(`${path} must have required property 'seconds'`);
  if (!file && a.seconds !== undefined) errors.push(`${path}/seconds only sounds from files say how long they are`);
  if (a.tone) {
    const seconds = toneSeconds(a.tone);
    if (!(seconds >= MIN_SECONDS && seconds <= MAX_TONE_SECONDS)) errors.push(`${path}/tone must be ${MIN_SECONDS} to ${MAX_TONE_SECONDS} seconds long`);
  }
  if (a.tune) checkTune(a.tune, `${path}/tune`, errors);
  const from = a.loopFrom ?? 0;
  if (from > 0 && (!loops(a) || from > soundSeconds(a) - MIN_SECONDS)) errors.push(`${path}/loopFrom must be before the end of a sound that loops`);
}
