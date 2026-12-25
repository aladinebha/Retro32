/**
 * Movements of a glTF file as clips of retro32. There a turn is a quaternion for each moment; here every bone has three angles, seen from how it is at rest,
 * and straight lines between the keys. So a movement is looked at closely enough that the lines follow it, and then every key goes that nobody would miss.
 */
import { anglesOf, apart, back, between, type Numbers, turnBy, turnOf } from './space.ts';

/** The most that an angle may be wrong between the keys, in radians: a fifth of a degree. */
const ANGLE = 0.0035;
/** The shortest time between two moments that are looked at. */
const CLOSE = 1 / 480;
/** Where between two moments a line is compared with what it stands for. The middle alone would miss a bend one way and then the other. */
const HERE = [0.5, 0.25, 0.75];
const MOST_KEYS = 1024;

export type Key = [time: number, value: number];

/** One list of a movement: the values at some times, and what is between them. */
export interface Channel {
  times: Numbers;
  /** `width` numbers for each time; three times as many when it is a `curve`: how it comes in, the value, how it goes out. */
  values: Numbers;
  width: number;
  how: 'step' | 'straight' | 'curve';
}

export function valueAt(c: Channel, t: number): number[] {
  const n = c.times.length;
  const width = c.width;
  const size = c.how === 'curve' ? width * 3 : width;
  const at = (i: number, part = c.how === 'curve' ? 1 : 0): number[] =>
    Array.from({ length: width }, (_, k) => c.values[i * size + part * width + k] as number);
  const unit = (v: number[]): number[] => {
    const l = width === 4 ? Math.hypot(...v) || 1 : 1;
    return v.map((x) => x / l);
  };
  if (n < 2 || t <= (c.times[0] as number)) return unit(at(0));
  if (t >= (c.times[n - 1] as number)) return unit(at(n - 1));
  let [lo, hi] = [0, n - 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((c.times[mid] as number) <= t) lo = mid;
    else hi = mid;
  }
  if (c.how === 'step') return unit(at(lo));
  const span = (c.times[hi] as number) - (c.times[lo] as number);
  const k = (t - (c.times[lo] as number)) / span;
  const [a, b] = [at(lo), at(hi)];
  if (c.how === 'straight') return width === 4 ? between(unit(a), unit(b), k) : a.map((v, i) => v + ((b[i] as number) - v) * k);
  const [out, into] = [at(lo, 2), at(hi, 0)];
  const [k2, k3] = [k * k, k * k * k];
  return unit(
    a.map(
      (v, i) =>
        (2 * k3 - 3 * k2 + 1) * v +
        (k3 - 2 * k2 + k) * span * (out[i] as number) +
        (3 * k2 - 2 * k3) * (b[i] as number) +
        (k3 - k2) * span * (into[i] as number),
    ),
  );
}

/** Of the angles that mean one and the same turn, those that are nearest to the ones before. */
function nearest([x, y, z]: readonly [number, number, number], to: readonly number[]): [number, number, number] {
  const near = (v: number, i: number): number => v + 2 * Math.PI * Math.round(((to[i] as number) - v) / (2 * Math.PI));
  const far = (a: readonly number[]): number => a.reduce((sum, v, i) => sum + Math.abs(v - (to[i] as number)), 0);
  const one: [number, number, number] = [near(x, 0), near(y, 1), near(z, 2)];
  const other: [number, number, number] = [near(Math.PI - x, 0), near(y + Math.PI, 1), near(z + Math.PI, 2)];
  return far(one) <= far(other) + 1e-9 ? one : other;
}

/** The moments that have to be looked at: the keys that are there, both sides of a jump, and the beginning and the end. */
function momentsOf(channels: readonly Channel[], from: number, to: number): number[] {
  const all = [from, to];
  for (const c of channels)
    for (let i = 0; i < c.times.length; i++) {
      const t = c.times[i] as number;
      if (t <= from || t >= to) continue;
      all.push(t);
      if (c.how === 'step' && t - CLOSE / 2 > from) all.push(t - CLOSE / 2);
    }
  const sorted = all.sort((a, b) => a - b);
  return sorted.filter((t, i) => i === 0 || t - (sorted[i - 1] as number) > 1e-5);
}

/** Leaves out every key without which a straight line is still within `by` of all the others. */
export function thinned(times: readonly number[], values: readonly number[], by: number): Key[] {
  const keep = new Set([0, times.length - 1]);
  const open: [number, number][] = [[0, times.length - 1]];
  for (let part = open.pop(); part; part = open.pop()) {
    const [a, b] = part;
    const [t0, v0, t1, v1] = [times[a], values[a], times[b], values[b]] as [number, number, number, number];
    let [worst, at] = [by, -1];
    for (let i = a + 1; i < b; i++) {
      const off = Math.abs((values[i] as number) - (v0 + ((v1 - v0) * ((times[i] as number) - t0)) / (t1 - t0)));
      if (off > worst) [worst, at] = [off, i];
    }
    if (at < 0) continue;
    keep.add(at);
    open.push([a, at], [at, b]);
  }
  return [...keep].sort((a, b) => a - b).map((i) => [times[i] as number, values[i] as number]);
}

export interface Angles {
  keys: [Key[], Key[], Key[]];
  /** The largest error, in radians. */
  off: number;
}

/** A turn over time as three lines of angles, seen from the turn at rest. */
export function anglesOver(turn: (t: number) => number[], channels: readonly Channel[], from: number, to: number, rest: Numbers): Angles {
  const away = (t: number): number[] => turnBy(back(rest), turn(t));
  const times: number[] = [];
  const angles: [number, number, number][] = [];
  let last: [number, number, number] = [0, 0, 0];
  const put = (t: number, a: [number, number, number]): void => {
    times.push(t);
    angles.push(a);
    last = a;
  };
  /** Looks between two moments, until straight lines between them are good enough. */
  const look = (t0: number, a0: [number, number, number], t1: number): void => {
    const a1 = nearest(anglesOf(away(t1)), a0);
    const mid = (t0 + t1) / 2;
    const off = (k: number): number => apart(turnOf(a0.map((v, i) => v + ((a1[i] as number) - v) * k) as [number, number, number]), away(t0 + (t1 - t0) * k));
    if (t1 - t0 > CLOSE && HERE.some((k) => off(k) > ANGLE / 4)) {
      look(t0, a0, mid);
      look(mid, last, t1);
    } else put(t1, a1);
  };
  const moments = momentsOf(channels, from, to);
  put(moments[0] as number, nearest(anglesOf(away(moments[0] as number)), [0, 0, 0]));
  for (let i = 1; i < moments.length; i++) look(moments[i - 1] as number, last, moments[i] as number);

  const lines = (by: number): [Key[], Key[], Key[]] =>
    [0, 1, 2].map((axis) =>
      thinned(
        times,
        angles.map((a) => a[axis] as number),
        by,
      ),
    ) as [Key[], Key[], Key[]];
  let by = ANGLE / 2;
  let keys = lines(by);
  while (keys.some((k) => k.length > MOST_KEYS)) {
    by *= 2;
    keys = lines(by);
  }
  let off = 0;
  const readers = keys.map(reader);
  for (const t of times) off = Math.max(off, apart(turnOf(readers.map((r) => r(t)) as [number, number, number]), away(t)));
  return { keys, off };
}

/** Reads a line of keys at times that only go on. */
function reader(keys: readonly Key[]): (t: number) => number {
  let i = 0;
  return (t) => {
    while (i + 1 < keys.length && (keys[i + 1] as Key)[0] <= t) i++;
    const [a, b] = [keys[i] as Key, keys[i + 1]];
    return !b || t <= a[0] ? a[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
  };
}

/** One number over time as a line of keys, at most `by` away from what it was. */
export function lineOver(value: (t: number) => number, channels: readonly Channel[], from: number, to: number, by: number): Key[] {
  const times: number[] = [];
  const values: number[] = [];
  const curved = channels.some((c) => c.how === 'curve');
  const look = (t0: number, v0: number, t1: number): void => {
    const [v1, mid] = [value(t1), (t0 + t1) / 2];
    const off = (k: number): number => Math.abs(value(t0 + (t1 - t0) * k) - (v0 + (v1 - v0) * k));
    if (curved && t1 - t0 > CLOSE && HERE.some((k) => off(k) > by / 4)) {
      look(t0, v0, mid);
      look(mid, values.at(-1) as number, t1);
    } else {
      times.push(t1);
      values.push(v1);
    }
  };
  const moments = momentsOf(channels, from, to);
  times.push(moments[0] as number);
  values.push(value(moments[0] as number));
  for (let i = 1; i < moments.length; i++) look(moments[i - 1] as number, values.at(-1) as number, moments[i] as number);
  let near = by;
  let keys = thinned(times, values, near);
  while (keys.length > MOST_KEYS) {
    near *= 2;
    keys = thinned(times, values, near);
  }
  return keys;
}
