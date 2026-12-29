/**
 * Characters that are made of bones and shapes, as the project file has them. A character is an entity with a Transform3D; its bones are entities below
 * it (`Bone`), and its parts are meshes that hang from a bone or from the character itself. The clips of its AnimationPlayer move the bones and parts by
 * their names. This file reads such a tree, turns one side of a body into the other, and changes the keys of clips; the commands are in `defs/`.
 */
import { isRObject, type JsonObject, type RObject } from './json.ts';

export type Vec3 = readonly [number, number, number];
type Triple = [number, number, number];

const objOf = (v: unknown): RObject | undefined => (isRObject(v as RObject) ? (v as RObject) : undefined);

// -- the tree -------------------------------------------------------------------------------------------

/** An entity below a character. */
export interface Limb {
  id: number;
  name: string;
  /** The character itself, or another limb. */
  parent: number;
  /** 1 for what hangs from the character itself. */
  depth: number;
  /** Where it is in the scene's list of entities. */
  index: number;
  components: RObject;
  bone: boolean;
}

/** Everything below an entity: parents before their children, the nearest first, and by id among those that are equally near. */
export function limbsOf(scene: RObject, id: number): Limb[] {
  const children = new Map<number, Limb[]>();
  for (const [index, e] of (Array.isArray(scene.entities) ? scene.entities : []).entries()) {
    if (!isRObject(e) || typeof e.parent !== 'number') continue;
    const components = objOf(e.components) ?? {};
    const limb: Limb = { id: Number(e.id), name: String(e.name), parent: e.parent, depth: 0, index, components, bone: components.Bone !== undefined };
    const siblings = children.get(e.parent);
    if (siblings) siblings.push(limb);
    else children.set(e.parent, [limb]);
  }
  const out: Limb[] = [];
  const seen = new Set([id]);
  for (let level = [id], depth = 1; level.length > 0; depth++) {
    const next = level.flatMap((p) => children.get(p) ?? []).filter((l) => !seen.has(l.id));
    next.sort((a, b) => a.id - b.id);
    for (const l of next) {
      seen.add(l.id);
      l.depth = depth;
      out.push(l);
    }
    level = next.map((l) => l.id);
  }
  return out;
}

export interface Track {
  target?: string;
  property: string;
  keys: [number, number][];
}

export interface Clip {
  duration: number;
  loop?: boolean | 'pingpong';
  next?: string;
  /** The bone (or other thing) that it moves with all that is below it, over the movement that the whole body has. */
  over?: string;
  interpolation?: 'linear' | 'smooth' | 'step';
  /** What a movement out of a model file looked like when it came (`clipMark`). */
  imported?: string;
  tracks: Track[];
  events?: { time: number; name: string }[];
}

/** The clips of an entity's AnimationPlayer that nobody else has. */
export const clipsOf = (components: RObject | undefined): Record<string, Clip> =>
  (objOf(objOf(components?.AnimationPlayer)?.clips) ?? {}) as unknown as Record<string, Clip>;

/** The model whose movements an entity has too, and where it is in the list of assets. */
export function sharedOf(project: RObject, components: RObject | undefined): { id: string; index: number; moves: Record<string, Clip> } | undefined {
  const id = objOf(components?.AnimationPlayer)?.model;
  if (typeof id !== 'string') return undefined;
  const assets = (project.assets ?? []) as unknown as { id: string; moves?: Record<string, Clip> }[];
  const index = assets.findIndex((a) => a.id === id);
  return index < 0 ? undefined : { id, index, moves: assets[index]?.moves ?? {} };
}

/** All movements that an entity can play: those of its model, and its own, which go before them. */
export const movesOf = (project: RObject, components: RObject | undefined): Record<string, Clip> => ({
  ...sharedOf(project, components)?.moves,
  ...clipsOf(components),
});

/** Whether the player of an entity moves others by their names. */
export const movesByName = (components: RObject | undefined): boolean =>
  objOf(components?.AnimationPlayer)?.model !== undefined || namesIn(components).size > 0;

/** The names that are in clips: of those whom they move, besides the entity that has them, and of those over which they play. */
export const namesOfClips = (clips: Readonly<Record<string, Clip>>): Set<string> =>
  new Set(Object.values(clips).flatMap((c) => [...c.tracks.map((t) => t.target), c.over].filter((n) => n !== undefined)));

/** Those in the own clips of a player. */
export const namesIn = (components: RObject | undefined): Set<string> => namesOfClips(clipsOf(components));

/**
 * Whom the names in the clips of a character mean, as the core finds them (`World::find_moved`): the nearest one below it that is called so, the lowest id
 * if several are equally near, and nobody who is below another player that moves things by name.
 */
export function whoIsMoved(limbs: readonly Limb[], names: ReadonlySet<string>): Map<string, Limb> {
  const found = new Map<string, Limb>();
  const elsewhere = new Set<number>();
  for (const l of limbs) {
    if (elsewhere.has(l.parent)) elsewhere.add(l.id);
    else {
      if (names.has(l.name) && !found.has(l.name)) found.set(l.name, l);
      if (movesByName(l.components)) elsewhere.add(l.id);
    }
  }
  return found;
}

// -- left and right --------------------------------------------------------------------------------------

/** A number that is written without a minus when it is nothing. */
const plain = (n: number): number => (n === 0 ? 0 : n);

/** A place, seen in a mirror that stands between left and right. */
export const mirroredPoint = ([x, y, z]: Vec3): Triple => [plain(-x), y, z];
/** A rotation [x, y, z, w], seen in that mirror. */
export const mirroredQuat = ([x, y, z, w]: readonly [number, number, number, number]): [number, number, number, number] => [x, plain(-y), plain(-z), w];
/** Angles about x, y and z, seen in that mirror. */
export const mirroredTurn = ([x, y, z]: Vec3): Triple => [x, plain(-y), plain(-z)];

/** The name of the thing on the other side ("Left arm" is "Right arm"), or undefined for one that names no side. Capital letters stay as they are. */
export function otherSide(name: string, from: string, to: string): string | undefined {
  const at = name.toLowerCase().indexOf(from.toLowerCase());
  if (at < 0 || from === '') return undefined;
  const was = name.slice(at, at + from.length);
  const like = was === was.toUpperCase() && was !== was.toLowerCase() ? to.toUpperCase() : /^\p{Lu}/u.test(was) ? to.charAt(0).toUpperCase() + to.slice(1) : to;
  return name.slice(0, at) + like + name.slice(at + from.length);
}

/** The name on the other side, whichever side a name is on; a name without a side is its own. */
export const swappedSide = (name: string, left: string, right: string): string => otherSide(name, left, right) ?? otherSide(name, right, left) ?? name;

// -- keys -------------------------------------------------------------------------------------------------

/** How a bone or another part is moved away from where it stands: turned by degrees, moved by metres, stretched. */
export interface Pose {
  degrees?: Vec3;
  move?: Vec3;
  scale?: Vec3;
}

/** Keys that are nearer to each other than this, in seconds, are at the same time. */
export const SAME_TIME = 0.0005;
export const sameTime = (a: number, b: number): boolean => Math.abs(a - b) < SAME_TIME;

const AXES = ['x', 'y', 'z'] as const;
/** The tracks behind each value of a pose, and how a value of the pose is written in a key. */
const KINDS = [
  { value: 'degrees', tracks: AXES.map((a) => `rotation.${a}`), write: (n: number) => round((n * Math.PI) / 180) },
  { value: 'move', tracks: AXES.map((a) => `position.${a}`), write: (n: number) => round(n) },
  { value: 'scale', tracks: AXES.map((a) => `scale.${a}`), write: (n: number) => round(n) },
] as const;
/** What a track says that moves nothing. */
const restOf = (property: string): number => (property.startsWith('scale') ? 1 : 0);

/** As many digits as the core keeps. */
function round(n: number): number {
  return plain(Number(n.toFixed(6)));
}

/** `yaw` is another name for `rotation.y`. */
const propertyOf = (t: Track): string => (t.property === 'yaw' ? 'rotation.y' : t.property);
const isOf = (t: Track, target: string | undefined, property: string): boolean => t.target === target && propertyOf(t) === property;

/** Puts a key into a list of keys, in the place of one at the same time. */
export function withKey(keys: readonly (readonly [number, number])[], time: number, value: number): [number, number][] {
  const others = keys.filter(([t]) => !sameTime(t, time)).map(([t, v]): [number, number] => [t, v]);
  const at = others.findIndex(([t]) => t > time);
  others.splice(at < 0 ? others.length : at, 0, [time, value]);
  return others;
}

/** The moments at which a clip that starts again is in the same pose: its start and its end. */
export const twins = (clip: Clip, time: number): number[] =>
  (clip.loop ?? true) === true && (sameTime(time, 0) || sameTime(time, clip.duration)) ? [0, clip.duration] : [time];

/**
 * A clip with one key more, in the track of its target (undefined: the character itself) and property. A track that is new starts from rest at the start of
 * the clip. In a clip that starts again, the start and the end are one moment, so they stay the same.
 */
export function withValue(clip: Clip, time: number, target: string | undefined, property: string, value: number): Clip {
  const at = clip.tracks.findIndex((t) => isOf(t, target, property));
  const put = (keys: readonly (readonly [number, number])[]) => twins(clip, time).reduce((k, t) => withKey(k, t, value), [...keys] as [number, number][]);
  if (at >= 0) return { ...clip, tracks: clip.tracks.map((t, i) => (i === at ? { ...t, keys: put(t.keys) } : t)) };
  const start = twins(clip, 0).map((t): [number, number] => [t, restOf(property)]);
  return { ...clip, tracks: [...clip.tracks, { ...(target === undefined ? {} : { target }), property, keys: put(start) }] };
}

/** A clip whose keys at `time` put a target into a pose. Values that say "as it stands" make no track of their own. */
export function withPose(clip: Clip, time: number, target: string | undefined, pose: Pose): Clip {
  let out = clip;
  for (const { value, tracks, write } of KINDS)
    for (const [axis, property] of tracks.entries()) {
      const wanted = pose[value]?.[axis];
      if (wanted === undefined) continue;
      const v = write(wanted);
      if (v !== restOf(property) || out.tracks.some((t) => isOf(t, target, property))) out = withValue(out, time, target, property, v);
    }
  return out;
}

/** A clip without the keys at a time: of everything, or of some targets only (undefined among them is the character itself). Tracks that are empty then go. */
export function withoutKeys(clip: Clip, time: number, targets?: ReadonlySet<string | undefined>): Clip {
  const times = twins(clip, time);
  const tracks = clip.tracks.flatMap((t) => {
    if (targets && !targets.has(t.target)) return [t];
    const keys = t.keys.filter(([at]) => !times.some((x) => sameTime(at, x)));
    return keys.length === 0 ? [] : [keys.length === t.keys.length ? t : { ...t, keys }];
  });
  return { ...clip, tracks };
}

/** The times at which a clip has keys, in order. */
export function keyTimes(clip: Clip): number[] {
  const all = clip.tracks.flatMap((t) => t.keys.map(([at]) => at)).sort((a, b) => a - b);
  return all.filter((t, i) => i === 0 || !sameTime(t, all[i - 1] as number));
}

/** The keys of a clip at a time, each with the track it is in. */
export const keysAt = (clip: Clip, time: number): { track: Track; value: number }[] =>
  clip.tracks.flatMap((track) => track.keys.filter(([at]) => sameTime(at, time)).map(([, value]) => ({ track, value })));

/** The tracks whose values change their sign in the mirror between left and right. */
const TURNS_ROUND = new Set(['position.x', 'rotation.y', 'rotation.z']);

/** A key as the thing on the other side has it. */
export const mirroredKey = (t: Track, value: number, left: string, right: string): { target: string | undefined; property: string; value: number } => ({
  target: t.target === undefined ? undefined : swappedSide(t.target, left, right),
  property: propertyOf(t),
  value: TURNS_ROUND.has(propertyOf(t)) ? plain(-value) : value,
});

/** A clip as it stands in the project file: what is as usual is left out. */
export const clipJson = (c: Clip): JsonObject => ({
  duration: c.duration,
  ...(c.loop !== undefined ? { loop: c.loop } : {}),
  ...(c.next !== undefined ? { next: c.next } : {}),
  ...(c.over !== undefined ? { over: c.over } : {}),
  ...(c.interpolation !== undefined ? { interpolation: c.interpolation } : {}),
  ...(c.imported !== undefined ? { imported: c.imported } : {}),
  tracks: c.tracks.map((t) => ({ ...(t.target !== undefined ? { target: t.target } : {}), property: t.property, keys: t.keys.map(([t0, v]) => [t0, v]) })),
  ...(c.events?.length ? { events: c.events.map((e) => ({ time: e.time, name: e.name })) } : {}),
});
