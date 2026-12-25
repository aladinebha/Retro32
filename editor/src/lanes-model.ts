/** The times of a timeline: which moment a hand means, and what is next to it. Plain functions, so they are tested without a browser. */
import { sameTime } from '@retro32/commands';

/** A time that a hand gives is kept to a thousandth of a second. */
export const tidyTime = (t: number): number => Math.round(t * 1000) / 1000 + 0;

/** The steps that a hand takes along a line of time, and the lines that are drawn: round numbers, and at most so many of them. */
export const stepOf = (duration: number, most = 60): number =>
  [0.001, 0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 5, 10, 60].find((s) => duration / s <= most + 0.001) ?? 100;

export const clampTime = (t: number, duration: number): number => Math.max(0, Math.min(duration, t));

/** A time that a hand means: on a key when one is within reach (in seconds), else on a step. */
export function meantTime(t: number, keys: readonly number[], duration: number, reach: number, step = stepOf(duration)): number {
  let best: number | undefined;
  for (const k of [...keys, 0, duration]) if (Math.abs(k - t) <= reach && (best === undefined || Math.abs(k - t) < Math.abs(best - t))) best = k;
  if (best !== undefined) return clampTime(best, duration);
  return clampTime(tidyTime(Math.round(t / step) * step), duration);
}

/** The key before (-1) or after (1) a time. In a movement that starts again the search does too. */
export function nextKey(keys: readonly number[], time: number, way: 1 | -1, around: boolean): number | undefined {
  const others = keys.filter((k) => !sameTime(k, time));
  const found = way > 0 ? others.find((k) => k > time) : others.filter((k) => k < time).at(-1);
  return found ?? (around ? (way > 0 ? others[0] : others.at(-1)) : undefined);
}
