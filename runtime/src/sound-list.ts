/**
 * What is heard in a running game, as the core tells it after a step (`World::take_sounds` in `core/crates/engine/src/sound.rs`) and as it travels to
 * the page: a flat list of numbers. The page gets the voices and the echo; which sounds began is for tests and agents and stays with the scripts.
 */

/** Most sounds at one time. */
export const MAX_VOICES = 32;
const HEAD = 4;
const VOICE = 7;
/** Seconds and amount of the echo. */
const ECHO = 2;
/** Most numbers of a list for the page. */
export const MAX_HEARD_NUMBERS = ECHO + MAX_VOICES * VOICE;

/** One sound that plays. */
export interface HeardVoice {
  /** Its number; a sound that starts gets a new one. */
  id: number;
  /** The number of the sound: its position in the project's assets plus one. */
  sound: number;
  /** Seconds of the sound that have been played. */
  time: number;
  loudness: number;
  /** -1 left, 1 right. */
  side: number;
  /** 2 is twice as fast and an octave higher. */
  pitch: number;
  loops: boolean;
  /** It is heard in the echo of the scene. */
  inRoom: boolean;
}

export interface Heard {
  echo: { seconds: number; amount: number };
  voices: HeardVoice[];
}

/** A sound that began: the entity it belongs to (0 for none) and the number of the sound. */
export type Beginning = [entity: number, sound: number];

/** Takes the core's list apart: the part for the page, and what began. */
export function splitSounds(list: Float64Array): { heard: number[]; began: Beginning[] } {
  const voices = list[0] ?? 0;
  const end = HEAD + voices * VOICE;
  const began: Beginning[] = [];
  for (let i = end; i + 1 < list.length; i += 2) began.push([list[i] as number, list[i + 1] as number]);
  return { heard: [...list.subarray(HEAD - ECHO, end)], began };
}

/** Whether two lists for the page say the same. The time that has passed does not count: the page has a clock. */
export function sameHeard(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => (i >= ECHO && (i - ECHO) % VOICE === 2) || v === b[i]);
}

const within = (v: number | undefined, min: number, max: number): number => Math.min(max, Math.max(min, v || 0));

/** Reads a list for the page. It comes from the Worker of the game's scripts, so every number is brought into the range that a loudspeaker can take. */
export function readHeard(list: readonly number[]): Heard {
  const voices: HeardVoice[] = [];
  for (let i = ECHO; i + VOICE <= list.length && voices.length < MAX_VOICES; i += VOICE) {
    const [id, sound, time, loudness, side, pitch, kind] = list.slice(i, i + VOICE);
    voices.push({
      id: within(id, 0, 0xffff_ffff),
      sound: within(sound, 0, 0xffff),
      time: within(time, 0, 86_400),
      loudness: within(loudness, 0, 4),
      side: within(side, -1, 1),
      pitch: within(pitch, 0.05, 16),
      loops: ((kind || 0) & 1) !== 0,
      inRoom: ((kind || 0) & 2) !== 0,
    });
  }
  return { echo: { seconds: within(list[0], 0, 10), amount: within(list[1], 0, 1) }, voices };
}
