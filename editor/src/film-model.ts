/**
 * What the Cinematic Studio knows about a cinematic: how its tracks look on the timeline, what a drag on the timeline or in the picture makes of them, and
 * what a new track, shot, line or key begins with. Plain functions of the project's own data, so they are tested without a browser. They never change
 * what they are given; the studio sends the track that comes back to the project (`cinematic.setTrack`).
 */
import { type RObject, sameTime, storyOf } from '@retro32/commands';
import {
  type CameraKey,
  type CameraTrack,
  type Cinematic,
  type EventItem,
  type Interpolation,
  LOOK_NUMBERS,
  type LookKey,
  type MoveKey,
  type MoveTrack,
  type Shot,
  type TextItem,
  type Track,
} from '@retro32/protocol/cinematic';
import type { Lane, Mark, Span } from './lanes.tsx';
import { tidyTime } from './lanes-model.ts';
import { quatToEuler, toRadians } from './math.ts';
import { assetsOf, clipNames, type EntityView, entityOf, type SceneView, sceneOf } from './project-view.ts';

export type TrackType = Track['type'];

/** What is worked on: a shot or an item of a track, or one key of a shot. */
export interface Spot {
  track: string;
  item?: number | undefined;
  key?: number | undefined;
}
/** A changed track, and what is to be worked on in it. */
export interface Changed {
  track: Track;
  spot: Spot;
}

export const filmsOf = (project: RObject): readonly Cinematic[] => (project.cinematics ?? []) as unknown as Cinematic[];
export const filmOf = (project: RObject, id: string): Cinematic | undefined => filmsOf(project).find((c) => c.id === id);
export const nameOfFilm = (c: Cinematic): string => c.name ?? c.id;

/**
 * The project as the picture of a cinematic needs it: its scene, itself, and what the lines and events of it name. While a cinematic plays nothing else
 * happens in the scene, so no scripts and no dialogues are there, and what comes after it is left out. `changed` takes the place of a track.
 */
export function projectForFilm(project: RObject, film: Cinematic, changed?: Track): RObject {
  const { prefabs: _, progress: __, cinematics: ___, story, scenes, ...rest } = project as Record<string, unknown>;
  const { next: ____, once: _____, ...own } = film;
  const scene = (scenes as SceneView[]).find((s) => s.id === film.scene);
  const entities = scene?.entities.map((e) => {
    const { Script: _s, DialoguePlayer: _d, ...components } = e.components;
    return { ...e, components };
  });
  const { characters } = (story ?? {}) as { characters?: unknown };
  const tracks = changed ? withTrack(film, changed).tracks : film.tracks;
  return {
    ...rest,
    entryScene: film.scene,
    scenes: scene ? [{ ...scene, fade: undefined, entities }] : [],
    ...(characters === undefined ? {} : { story: { characters } }),
    cinematics: [{ ...own, tracks }],
  } as unknown as RObject;
}

export function withTrack(film: Cinematic, track: Track): Cinematic {
  const there = film.tracks.some((t) => t.id === track.id);
  return { ...film, tracks: there ? film.tracks.map((t) => (t.id === track.id ? track : t)) : [...film.tracks, track] };
}

/** A copy of the project in which the game begins with this cinematic, to be watched as a player sees it: with sound, and with skipping. */
export function playFilm(project: RObject, id: string): RObject | undefined {
  const film = filmOf(project, id);
  if (!film) return undefined;
  const cinematics = filmsOf(project).map((c) => {
    const { opens: _, once: __, ...rest } = c;
    return c.scene !== film.scene ? c : c.id === id ? { ...rest, opens: true } : rest;
  });
  return { ...project, entryScene: film.scene, cinematics } as unknown as RObject;
}

// -- curves ----------------------------------------------------------------------------------------------------

type Curve = (readonly [time: number, value: readonly number[]])[];

/** The keys that say something about one property. */
export function curveOf(keys: readonly { time: number }[], name: string): Curve {
  const out: Curve = [];
  for (const k of keys) {
    const v = (k as Record<string, unknown>)[name];
    if (typeof v === 'number') out.push([k.time, [v]]);
    else if (Array.isArray(v)) out.push([k.time, v as number[]]);
  }
  return out;
}

/** The value of a curve at a time, as the engine works it out (`along` in `core/crates/engine/src/cinematic.rs`). */
export function along(keys: Curve, t: number, between: Interpolation = 'smooth'): number[] | undefined {
  const [first, last] = [keys[0], keys.at(-1)];
  if (!first || !last) return undefined;
  if (t <= first[0]) return [...first[1]];
  if (t >= last[0]) return [...last[1]];
  const next = keys.findIndex((k) => k[0] > t);
  const [a, b] = [keys[next - 1], keys[next]];
  if (!a || !b) return [...last[1]];
  if (between === 'step') return [...a[1]];
  const h = b[0] - a[0];
  const s = (t - a[0]) / h;
  if (between === 'linear') return a[1].map((v, i) => v + ((b[1][i] ?? v) - v) * s);
  const [m0, m1] = [tangent(keys, next - 1), tangent(keys, next)];
  const [s2, s3] = [s * s, s * s * s];
  return a[1].map((v, i) => {
    const to = b[1][i] ?? v;
    return v * (2 * s3 - 3 * s2 + 1) + (m0[i] ?? 0) * (s3 - 2 * s2 + s) * h + to * (3 * s2 - 2 * s3) + (m1[i] ?? 0) * (s3 - s2) * h;
  });
}

function tangent(keys: Curve, i: number): number[] {
  const [before, here, after] = [keys[i - 1], keys[i], keys[i + 1]];
  if (!before || !here || !after) return [];
  const [h0, h1] = [here[0] - before[0], after[0] - here[0]];
  const d0 = here[1].map((v, k) => (v - (before[1][k] ?? v)) / h0);
  const d1 = here[1].map((v, k) => ((after[1][k] ?? v) - v) / h1);
  if (d0.every((d) => d === 0) || d1.every((d) => d === 0)) return [];
  return d0.map((d, k) => (d * h1 + (d1[k] ?? 0) * h0) / (h0 + h1));
}

// -- the timeline ------------------------------------------------------------------------------------------------

export const TRACK_LABEL: Readonly<Record<TrackType, string>> = {
  camera: 'Camera',
  move: 'Moves',
  clip: 'Plays',
  text: 'Words',
  sound: 'Sound',
  show: 'Seen',
  look: 'Light and look',
  event: 'Events',
};

/** Which colour a track has: the kinds of tracks keep theirs wherever they are shown. */
export const TRACK_TONE: Readonly<Record<TrackType, string>> = {
  camera: 'camera',
  move: 'people',
  clip: 'people',
  text: 'words',
  sound: 'sound',
  show: 'world',
  look: 'world',
  event: 'events',
};

const thingName = (scene: SceneView | undefined, id: number): string => entityOf(scene, id)?.name ?? `#${id}`;

/** What a track is called when nobody has given it a name. */
export function trackName(t: Track, scene: SceneView | undefined, both = false): string {
  if (t.name !== undefined) return t.name;
  if (t.type === 'camera') return both && t.view ? `Camera ${t.view.toUpperCase()}` : TRACK_LABEL.camera;
  if (t.type === 'move') return `${thingName(scene, t.entity)} moves`;
  if (t.type === 'clip') return `${thingName(scene, t.entity)} plays`;
  if (t.type === 'show') return `${thingName(scene, t.entity)} is seen`;
  if (t.type === 'text') return thingName(scene, t.entity);
  return TRACK_LABEL[t.type];
}

/** The ids of the lanes: a camera has two, one with its shots and one with the keys in them. */
export const KEYS_OF = '/keys';
export const trackOfLane = (lane: string): string => (lane.endsWith(KEYS_OF) ? lane.slice(0, -KEYS_OF.length) : lane);

const eventLabel = (e: EventItem): string => (e.type === 'event' ? e.name : e.type === 'set' ? `${e.var} = ${String(e.value)}` : `${e.var} + ${e.value}`);

/** What a cinematic looks like on the timeline. `spot` is what is worked on. */
export function lanesOf(film: Cinematic, scene: SceneView | undefined, spot: Partial<Spot>, cast: (id: string) => string | undefined): Lane[] {
  const both = film.tracks.filter((t) => t.type === 'camera').length > 1;
  return film.tracks.flatMap((t): Lane[] => {
    const on = spot.track === t.id;
    const isOn = (i: number): boolean => on && spot.item === i;
    const lane = { id: t.id, label: trackName(t, scene, both), on, tone: TRACK_TONE[t.type] };
    const until = (list: readonly { time: number }[], i: number): number => (list[i + 1]?.time ?? film.seconds) - (list[i]?.time ?? 0);
    if (t.type === 'camera')
      return [
        {
          ...lane,
          marks: t.shots.map((s, i) => ({
            id: String(i),
            time: s.time,
            seconds: until(t.shots, i),
            label: s.name ?? `Shot ${i + 1}`,
            on: isOn(i) && spot.key === undefined,
          })),
        },
        {
          ...lane,
          id: t.id + KEYS_OF,
          label: '',
          marks: t.shots.flatMap((s, i) =>
            // What a shot does after the next one has begun is not seen.
            s.keys.flatMap((k, n): Mark[] =>
              n > 0 && k.time >= until(t.shots, i) ? [] : [{ id: `${i}.${n}`, time: s.time + k.time, on: isOn(i) && spot.key === n }],
            ),
          ),
        },
      ];
    if (t.type === 'move' || t.type === 'look') return [{ ...lane, marks: t.keys.map((k, i) => ({ id: String(i), time: k.time, on: isOn(i) })) }];
    if (t.type === 'text')
      return [
        {
          ...lane,
          sizes: true,
          marks: t.items.map((x, i) => {
            const who = x.who === undefined ? undefined : cast(x.who);
            return { id: String(i), time: x.time, seconds: x.seconds, label: who === undefined ? x.text : `${who}: ${x.text}`, on: isOn(i) };
          }),
        },
      ];
    if (t.type === 'clip' || t.type === 'show')
      return [
        {
          ...lane,
          marks: t.items.map((x, i) => ({
            id: String(i),
            time: x.time,
            seconds: until(t.items, i),
            label: 'clip' in x ? x.clip : x.visible ? 'seen' : 'hidden',
            on: isOn(i),
          })),
        },
      ];
    return [
      {
        ...lane,
        marks: t.items.map((x, i) => ({
          id: String(i),
          time: x.time,
          label: 'type' in x ? eventLabel(x) : 'sound' in x && x.sound !== undefined ? x.sound : 'silence',
          on: isOn(i),
        })),
      },
    ];
  });
}

/** Which item, or which key of a shot, a mark stands for. */
export function spotOf(lane: string, mark: string | undefined): Spot {
  const track = trackOfLane(lane);
  if (mark === undefined) return { track };
  const [item, key] = mark.split('.').map(Number);
  return { track, item, ...(key === undefined ? {} : { key }) };
}

/** When something is: a shot, an item, or a key of a shot. */
export function timeOf(film: Cinematic, spot: Partial<Spot>): number | undefined {
  const t = film.tracks.find((x) => x.id === spot.track);
  if (!t || spot.item === undefined) return undefined;
  const item = partsOf(t)[spot.item];
  if (!item || spot.key === undefined) return item?.time;
  const key = (item as Shot).keys?.[spot.key];
  return key && item.time + key.time;
}

/** What of a track is at a moment: the key or the item that begins then, or the shot or the line that is seen. */
export function spotAt(film: Cinematic, track: Track, time: number): Spot {
  const parts = partsOf(track);
  const last = parts.filter((x) => x.time <= time + 1e-6).length - 1;
  const item = parts[last];
  if (!item) return { track: track.id };
  if (track.type === 'camera') {
    const key = track.shots[last]?.keys.findIndex((k) => sameTime(item.time + k.time, time)) ?? -1;
    return { track: track.id, item: last, ...(key > 0 ? { key } : {}) };
  }
  const until =
    track.type === 'text' ? item.time + (track.items[last]?.seconds ?? 0) : track.type === 'clip' || track.type === 'show' ? film.seconds : item.time;
  return { track: track.id, ...(time <= until + 1e-6 ? { item: last } : {}) };
}

/** Every moment at which something begins, for the hand to find and for going from one to the next. */
export function momentsOf(film: Cinematic, track?: string): number[] {
  const out = new Set<number>(track === undefined ? film.markers?.map((m) => m.time) : []);
  for (const t of film.tracks) {
    if (track !== undefined && t.id !== track) continue;
    for (const x of partsOf(t)) {
      out.add(x.time);
      if ('seconds' in x) out.add(tidyTime(x.time + (x as TextItem).seconds));
      if ('keys' in x) for (const k of (x as Shot).keys) out.add(tidyTime(x.time + k.time));
    }
  }
  return [...out].filter((t) => t <= film.seconds).sort((a, b) => a - b);
}

// -- changing a track -----------------------------------------------------------------------------------------------

type Item = { time: number };
const partsOf = (t: Track): readonly Item[] => (t.type === 'camera' ? t.shots : 'keys' in t ? t.keys : t.items);
function withParts(t: Track, parts: readonly Item[]): Track {
  const key = t.type === 'camera' ? 'shots' : 'keys' in t ? 'keys' : 'items';
  return { ...t, [key]: parts } as unknown as Track;
}
const byTime = (a: Item, b: Item): number => a.time - b.time;

/** The free moment nearest to a wished one: no two shots, keys or items of a track begin at once. */
function freeTime(others: readonly Item[], wish: number, most: number, step = 0.05): number {
  const free = (t: number): boolean => t >= 0 && t <= most && !others.some((o) => sameTime(o.time, t));
  const at = tidyTime(Math.min(most, Math.max(0, wish)));
  for (let n = 0; n <= others.length + 1; n++) for (const t of [at + n * step, at - n * step]) if (free(tidyTime(t))) return tidyTime(t);
  return at;
}

/** Where a line fits that is wished at a moment: beside the others, as near to it as there is room for it. */
function freeSpan(others: readonly TextItem[], wish: Span, most: number): Required<Span> | undefined {
  const seconds = wish.seconds ?? 0;
  let best: number | undefined;
  let from = 0;
  for (const o of [...others, { time: most, seconds: 0 }]) {
    // A gap that is as long as the line, but for what is lost to rounding.
    if (o.time - from >= seconds - 1e-6) {
      const at = Math.min(Math.max(wish.time, from), Math.max(from, o.time - seconds));
      if (best === undefined || Math.abs(at - wish.time) < Math.abs(best - wish.time)) best = at;
    }
    from = o.time + o.seconds;
  }
  return best === undefined ? undefined : { time: tidyTime(best), seconds: tidyTime(seconds) };
}

/** A track with one of its parts at another moment. */
export function moved(film: Cinematic, spot: Spot, to: Span): Changed | undefined {
  const track = film.tracks.find((t) => t.id === spot.track);
  const parts = track ? partsOf(track) : [];
  const item = spot.item === undefined ? undefined : parts[spot.item];
  if (!track || !item || spot.item === undefined) return undefined;
  const others = parts.filter((_, i) => i !== spot.item);
  if (spot.key !== undefined) {
    const shot = item as Shot;
    const key = shot.keys[spot.key];
    if (!key) return undefined;
    const rest = shot.keys.filter((k) => k !== key);
    const wish = Math.min(Math.max(0, to.time - shot.time), (parts[spot.item + 1]?.time ?? film.seconds) - shot.time);
    const here = { ...key, time: freeTime(rest, wish, film.seconds) };
    const keys = whole([...rest, here].sort(byTime));
    return {
      track: withParts(
        track,
        parts.map((s) => (s === item ? { ...shot, keys } : s)),
      ),
      spot: { ...spot, key: keys.findIndex((k) => k.time === here.time) },
    };
  }
  let here: Item;
  if (track.type === 'text') {
    const span = freeSpan(others as TextItem[], { time: to.time, seconds: to.seconds ?? (item as TextItem).seconds }, film.seconds);
    if (!span) return undefined;
    here = { ...item, ...span };
  } else here = { ...item, time: track.type === 'event' ? tidyTime(to.time) : freeTime(others, to.time, film.seconds) };
  return put(track, others, here);
}

/** A track with one more part, and the place of that part. */
function put(track: Track, others: readonly Item[], here: Item): Changed {
  const parts = [...others, here].sort(byTime);
  return { track: withParts(track, parts), spot: { track: track.id, item: parts.indexOf(here) } };
}

/** The first key of a shot says everything that is needed: what it does not say is taken from the next one that does. */
function whole(keys: readonly CameraKey[]): CameraKey[] {
  const [first, ...rest] = keys;
  if (!first) return [];
  const out: Record<string, unknown> = { ...first };
  for (const name of ['centre', 'eye', 'target']) {
    const said = rest.find((k) => (k as unknown as Record<string, unknown>)[name] !== undefined) as Record<string, unknown> | undefined;
    if (out[name] === undefined && said) out[name] = said[name];
  }
  return [out as unknown as CameraKey, ...rest];
}

/** A track without one of its parts; undefined when that was the last shot, without which there is no camera track. */
export function without(track: Track, spot: Spot): Changed | undefined {
  const parts = partsOf(track);
  const item = spot.item === undefined ? undefined : parts[spot.item];
  if (!item) return undefined;
  const keys = spot.key === undefined ? [] : (item as Shot).keys.filter((_, i) => i !== spot.key);
  if (keys.length > 0)
    return {
      track: withParts(
        track,
        parts.map((s) => (s === item ? { ...s, keys: whole(keys) } : s)),
      ),
      spot: { track: track.id, item: spot.item },
    };
  if (track.type === 'camera' && parts.length === 1) return undefined;
  return {
    track: withParts(
      track,
      parts.filter((x) => x !== item),
    ),
    spot: { track: track.id },
  };
}

/** A track with other values in one of its parts: null takes a value away. */
export function patched(track: Track, spot: Spot, patch: Readonly<Record<string, unknown>>): Track {
  const change = (x: object): object => {
    const out = { ...x } as Record<string, unknown>;
    for (const [name, value] of Object.entries(patch)) {
      const old = out[name];
      if (value === null) delete out[name];
      else if (isPlain(value) && isPlain(old)) out[name] = merged(old, value);
      else out[name] = value;
    }
    return out;
  };
  return withParts(
    track,
    partsOf(track).map((x, i) => {
      if (i !== spot.item) return x;
      if (spot.key === undefined) return change(x) as Item;
      const shot = x as Shot;
      return { ...shot, keys: shot.keys.map((k, n) => (n === spot.key ? (change(k) as CameraKey) : k)) } as Shot;
    }),
  );
}
const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const merged = (old: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries({ ...old, ...patch }).filter(([, v]) => v !== null));

// -- cameras -----------------------------------------------------------------------------------------------------------

/** Where a camera is, in the names of its keys. */
export type CameraPlace = Omit<CameraKey, 'time'>;
/** The camera of the game or of the picture: what a shot has that does not say it itself. */
export type OwnView = Required<Pick<CameraPlace, 'centre' | 'zoom'>> | Required<Pick<CameraPlace, 'eye' | 'target' | 'fovY'>>;

/** The place in `track.shots` of the shot that is seen at a time, or -1 before the first one. */
export const shotAt = (track: CameraTrack, time: number): number => track.shots.filter((s) => s.time <= time + 1e-6).length - 1;

/** Where the keys of a shot put the camera at a time of the cinematic, without its shaking and without what it follows. */
export function cameraAt(shot: Shot, time: number): CameraPlace {
  const out: Record<string, unknown> = {};
  for (const name of ['centre', 'eye', 'target'] as const) {
    const v = along(curveOf(shot.keys, name), time - shot.time, shot.interpolation);
    if (v) out[name] = v;
  }
  for (const name of ['zoom', 'rotation', 'fovY', 'roll'] as const) {
    const v = along(curveOf(shot.keys, name), time - shot.time, shot.interpolation);
    if (v) out[name] = v[0];
  }
  return out;
}

/** Numbers as a hand gives them: a hundredth of a pixel, a thousandth of a metre. */
const tidy = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1000) / 1000 + 0 : Array.isArray(v) ? v.map(tidy) : v);
const tidied = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tidy(v)])) as T;

/** Writes down where the camera is at a time: a key in the shot that is seen then, or the first shot. */
export function putCamera(track: CameraTrack, time: number, place: CameraPlace): Changed {
  const i = shotAt(track, time);
  const shot = track.shots[i];
  const value = tidied(place);
  if (!shot) return put(track, track.shots, { time: tidyTime(time), keys: [{ time: 0, ...value }] } as Shot);
  const at = tidyTime(time - shot.time);
  const { keys, key } = putKey(shot.keys, at, value);
  return { track: { ...track, shots: track.shots.map((s) => (s === shot ? { ...s, keys: whole(keys) } : s)) }, spot: { track: track.id, item: i, key } };
}

function putKey<T extends Item>(keys: readonly T[], time: number, value: object): { keys: T[]; key: number } {
  const there = keys.findIndex((k) => sameTime(k.time, time));
  const next = there >= 0 ? keys.map((k, i) => (i === there ? { ...k, ...value } : k)) : [...keys, { time, ...value } as unknown as T].sort(byTime);
  return { keys: next, key: there >= 0 ? there : next.findIndex((k) => k.time === time) };
}

/** A new shot from this moment on, seen from where the camera is now. */
export function cutAt(track: CameraTrack, time: number, now: CameraPlace): Changed | undefined {
  if (track.shots.some((s) => sameTime(s.time, time))) return undefined;
  const { rotation, roll, ...place } = now;
  const turned = { ...(rotation ? { rotation } : {}), ...(roll ? { roll } : {}) };
  return put(track, track.shots, { time: tidyTime(time), keys: [{ time: 0, ...tidied({ ...place, ...turned }) }] } as Shot);
}

// -- movements -----------------------------------------------------------------------------------------------------------

/** Where a thing is at a time, in the numbers of its own transform: as its keys say it, or as it stands. */
export function placeAt(track: MoveTrack, thing: EntityView | undefined, time: number): Omit<MoveKey, 'time'> {
  const flat = thing?.components.Transform2D as { position?: number[]; rotation?: number; scale?: number[] } | undefined;
  const deep = thing?.components.Transform3D as { position?: number[]; rotation?: number[]; scale?: number[] } | undefined;
  const at = (name: string): number[] | undefined => along(curveOf(track.keys, name), time, track.interpolation);
  if (deep)
    return {
      position: at('position') ?? deep.position ?? [0, 0, 0],
      rotation: at('rotation') ?? quatToEuler((deep.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]).map(toRadians),
      scale: at('scale') ?? deep.scale ?? [1, 1, 1],
    };
  return {
    position: at('position') ?? flat?.position ?? [0, 0],
    rotation: at('rotation')?.[0] ?? flat?.rotation ?? 0,
    scale: at('scale') ?? flat?.scale ?? [1, 1],
  };
}

export function putMove(track: MoveTrack, time: number, value: Omit<MoveKey, 'time'>): Changed {
  const { keys, key } = putKey(track.keys, tidyTime(time), tidied(value));
  return { track: { ...track, keys }, spot: { track: track.id, item: key } };
}

// -- something new --------------------------------------------------------------------------------------------------------

export interface Refusal {
  problem: string;
}

/** What is put on a track at a moment. For a camera that is a cut; its keys are made with `putCamera`. */
export function addedAt(project: RObject, film: Cinematic, track: Track, time: number, now: CameraPlace | undefined): Changed | Refusal {
  const scene = sceneOf(project, film.scene);
  const there = partsOf(track).findIndex((x) => sameTime(x.time, time));
  if (track.type === 'text') {
    const span = freeSpan(track.items, { time, seconds: 2 }, film.seconds) ?? freeSpan(track.items, { time, seconds: 0.5 }, film.seconds);
    if (!span) return { problem: 'There is no room for another line. Make one of the lines shorter, or the cinematic longer.' };
    return put(track, track.items, { ...span, text: 'What is said' } as TextItem);
  }
  // Two events may be at one moment; of everything else there is one, which is shown.
  if (there >= 0 && track.type !== 'event') return { track, spot: { track: track.id, item: there } };
  if (track.type === 'camera') return (now && cutAt(track, time, now)) ?? { problem: 'The picture is not there yet. Wait a moment, and cut again.' };
  if (track.type === 'move') return putMove(track, time, placeAt(track, entityOf(scene, track.entity), time));
  if (track.type === 'show') {
    const before = track.items.filter((x) => x.time < time).at(-1);
    return put(track, track.items, { time, visible: !(before?.visible ?? true) } as Item);
  }
  if (track.type === 'clip') {
    const names = clipsOfThing(project, entityOf(scene, track.entity));
    const before = track.items.filter((x) => x.time < time).at(-1)?.clip;
    const clip = names.find((n) => n !== before) ?? names[0];
    return clip === undefined ? { problem: `${thingName(scene, track.entity)} has no clip or movement yet.` } : put(track, track.items, { time, clip } as Item);
  }
  if (track.type === 'sound') {
    const [sound] = assetsOf(project, 'sound');
    return sound ? put(track, track.items, { time, sound: sound.id } as Item) : { problem: 'The project has no sound yet. Add one under Assets.' };
  }
  if (track.type === 'look') {
    const now: Record<string, unknown> = {};
    for (const name of Object.keys(LOOK_NUMBERS)) {
      const v = along(curveOf(track.keys, name), time, track.interpolation)?.[0];
      if (v !== undefined) now[name] = v;
    }
    return put(track, track.keys, { time, ...tidied(Object.keys(now).length > 0 ? now : { fade: 0 }) } as LookKey);
  }
  return put(track, track.items, { time, type: 'event', name: 'now' } as Item);
}

/** The movements or the clips that a thing can play. */
export const clipsOfThing = (project: RObject, thing: EntityView | undefined): string[] =>
  clipNames(project, thing, thing?.components.AnimationPlayer !== undefined ? 'AnimationPlayer' : 'SpriteAnimator');

/** What can still be put on a track of its own, and the things of the scene that it can be about. */
export interface NewTrack {
  type: TrackType;
  view?: '2d' | '3d';
  label: string;
  about: string;
  things?: readonly EntityView[];
}

/** The tracks that a cinematic can get. */
export function newTracks(project: RObject, film: Cinematic): NewTrack[] {
  const things = sceneOf(project, film.scene)?.entities ?? [];
  const { kind } = project;
  const views = (kind === 'hybrid' ? (['3d', '2d'] as const) : [kind as '2d' | '3d']).filter(
    (view) => !film.tracks.some((t) => t.type === 'camera' && (t.view ?? (kind === '2d' ? '2d' : '3d')) === view),
  );
  const has = (...names: string[]): EntityView[] => things.filter((e) => names.some((n) => e.components[n] !== undefined));
  const list: NewTrack[] = [
    ...views.map(
      (view): NewTrack => ({
        type: 'camera',
        ...(kind === 'hybrid' ? { view } : {}),
        label: kind === 'hybrid' ? `Camera in ${view.toUpperCase()}` : 'Camera',
        about: 'What the player sees: shots, one after the other.',
      }),
    ),
    { type: 'move', label: 'Something moves', about: 'A person walks in, a door opens.', things: has('Transform2D', 'Transform3D') },
    {
      type: 'clip',
      label: 'Somebody plays a clip',
      about: 'Walks, waves, falls: the movements and clips that it has.',
      things: has('AnimationPlayer', 'SpriteAnimator').filter((e) => clipsOfThing(project, e).length > 0),
    },
    { type: 'text', label: 'Words', about: 'What is said and told, on a text of the scene.', things: has('Text2D') },
    { type: 'sound', label: 'Sound and music', about: 'Sounds, and another music.' },
    { type: 'show', label: 'Something appears', about: 'Shows and hides a thing.', things },
    { type: 'look', label: 'Light and look', about: 'Fades to black, makes it night, lets it glow.' },
    { type: 'event', label: 'Events', about: 'Tells the scripts something, and sets variables.' },
  ];
  return list.filter((n) => (n.things === undefined || n.things.length > 0 || n.type === 'text') && !(n.type === 'text' && kind === '3d'));
}

/** The text on which the cinematics of a scene already say something. */
export const textOfFilms = (project: RObject, scene: string): number | undefined =>
  filmsOf(project)
    .filter((f) => f.scene === scene)
    .flatMap((f) => f.tracks)
    .find((t) => t.type === 'text')?.entity;

/** A new track with something on it at this moment, so that there is something to change. */
export function trackFor(
  project: RObject,
  film: Cinematic,
  n: Pick<NewTrack, 'type' | 'view'>,
  thing: number | undefined,
  time: number,
  now: CameraPlace | undefined,
): Changed | Refusal {
  const id = freeId(
    film.tracks.map((t) => t.id),
    n.type,
  );
  if (n.type === 'camera') {
    if (!now) return { problem: 'The picture is not there yet. Wait a moment, and try again.' };
    // What is seen before the first shot is the camera of the game: a cinematic mostly begins with its own.
    const shot = { time: 0, keys: [{ time: 0, ...tidied(now) }] } as Shot;
    return { track: { id, type: 'camera', ...(n.view ? { view: n.view } : {}), shots: [shot] }, spot: { track: id, item: 0 } };
  }
  const about = thing === undefined ? {} : { entity: thing };
  const empty = { id, type: n.type, ...about, [n.type === 'move' || n.type === 'look' ? 'keys' : 'items']: [] } as unknown as Track;
  return addedAt(project, film, empty, n.type === 'look' && time === 0 ? 0 : time, now);
}

export function freeId(taken: readonly string[], base: string): string {
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** The name of a character of the story, for whoever reads the timeline. */
export function castOf(project: RObject): (id: string) => string | undefined {
  const names = new Map((storyOf(project).characters ?? []).map((c) => [c.id, c.name ?? c.id]));
  return (id) => names.get(id);
}
