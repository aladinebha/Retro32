/**
 * What the character editor knows about bodies and movements, worked out from the project's own data: which character an entity belongs to, what a press
 * on a body means, which colours it has, where the keys of a movement are, and how a bone that somebody turned by hand becomes the angles of a key.
 * Everything here is a plain function, so it is tested without a browser. Where a bone is in the middle of a movement is not worked out here: the
 * engine's own core is asked (`scene-view.ts`), so what a person poses is what the game plays.
 */
import {
  type Clip,
  clipsOf,
  type JsonObject,
  keysAt,
  keyTimes,
  type Limb,
  limbsOf,
  mirroredPoint,
  mirroredTurn,
  type Pose,
  type RObject,
  sameTime,
  swappedSide,
  twins,
} from '@retro32/commands';
import { type T3, toLocal3 } from './geometry3d.ts';
import { quatToEuler, type Vec3 } from './math.ts';
import { qConjugate, qMul } from './math3d.ts';
import type { EntityView, SceneView } from './project-view.ts';

// -- bodies ----------------------------------------------------------------------------------------------

const isBone = (e: EntityView | undefined): boolean => e?.components.Bone !== undefined;

/** Who is who in a scene: its entities by their numbers, and those that bones hang from. */
interface Kin {
  byId: Map<number, EntityView>;
  bodies: Set<number>;
}
const kinOf = (scene: SceneView): Kin => ({
  byId: new Map(scene.entities.map((e) => [e.id, e])),
  bodies: new Set(scene.entities.flatMap((e) => (isBone(e) && e.parent !== undefined ? [e.parent] : []))),
});
const isBody = (kin: Kin, e: EntityView): boolean => !isBone(e) && kin.bodies.has(e.id);

/** An entity and everything it hangs from, itself first. */
function lineOf(kin: Kin, id: number): EntityView[] {
  const out = new Set<EntityView>();
  for (let e = kin.byId.get(id); e && !out.has(e); e = e.parent === undefined ? undefined : kin.byId.get(e.parent)) out.add(e);
  return [...out];
}

const homeOf = (kin: Kin, id: number): number | undefined => lineOf(kin, id).find((e) => isBody(kin, e))?.id;

function boneIn(kin: Kin, character: number, id: number): number | undefined {
  let bone: number | undefined;
  for (const e of lineOf(kin, id)) {
    if (e.id === character) return bone;
    // The bones of somebody who sits on this character are not its own.
    if (isBody(kin, e)) bone = undefined;
    else if (isBone(e)) bone ??= e.id;
  }
  return undefined;
}

/** The character that an entity is, or is a part of: the nearest one, on the way up, that is no bone and has a bone right below it. */
export const characterOf = (scene: SceneView, id: number): number | undefined => homeOf(kinOf(scene), id);

/** Who moves when an entity is animated: its character, or the entity itself when it is a thing in 3D without bones (a door, a coin). */
export function moverOf(scene: SceneView, id: number): number | undefined {
  const body = characterOf(scene, id);
  if (body !== undefined) return body;
  const e = scene.entities.find((x) => x.id === id);
  return e?.components.Transform3D !== undefined && !isBone(e) && e.components.Camera3D === undefined && e.components.Light === undefined ? id : undefined;
}

/** The bone that an entity of a character moves with: itself if it is one, else the nearest it hangs from. */
export const boneOf = (scene: SceneView, character: number, id: number): number | undefined => boneIn(kinOf(scene), character, id);

export interface Body {
  id: number;
  name: string;
  /** Everything below it that is a part of it, parents before their children. Somebody who sits on it is not. */
  limbs: Limb[];
  bones: Limb[];
  /** What can be seen of it, except the character itself. */
  parts: Limb[];
  clips: Record<string, Clip>;
  /** The movement it starts with. */
  first: string | undefined;
}

/** A character, or another thing that is animated. */
export function bodyOf(scene: SceneView, id: number): Body | undefined {
  const e = scene.entities.find((x) => x.id === id);
  if (!e) return undefined;
  const kin = kinOf(scene);
  const alone = !kin.bodies.has(id);
  const limbs = limbsOf(scene as unknown as RObject, id).filter((l) => (alone ? homeOf(kin, l.id) === undefined : homeOf(kin, l.id) === id));
  const components = e.components as RObject;
  const clips = clipsOf(components);
  const wish = (components.AnimationPlayer as { clip?: string } | undefined)?.clip;
  return {
    id,
    name: e.name,
    limbs,
    bones: limbs.filter((l) => l.bone),
    parts: limbs.filter((l) => l.components.MeshRenderer !== undefined),
    clips,
    first: wish !== undefined && Object.hasOwn(clips, wish) ? wish : Object.keys(clips)[0],
  };
}

/**
 * What a press on things means, the best guess first. The first press on a character takes the whole of it, a second one the bone under the pointer and
 * a third one the shape. Who is already at work inside of a character stays on that level: another press takes another bone, or another shape.
 * While a character is posed only its bones count, and nothing else in the scene can be hit.
 */
export function tapOrder(scene: SceneView, hits: readonly number[], selected: number | undefined, posing?: number): number[] {
  const out = new Set<number>();
  const kin = kinOf(scene);
  const home = selected === undefined ? undefined : homeOf(kin, selected);
  const level = home === undefined || selected === undefined || selected === home ? 'whole' : isBone(kin.byId.get(selected)) ? 'bone' : 'shape';
  for (const hit of hits) {
    const body = posing ?? homeOf(kin, hit);
    if (body === undefined) {
      out.add(hit);
      continue;
    }
    if (posing !== undefined && !lineOf(kin, hit).some((e) => e.id === body)) continue;
    const bone = boneIn(kin, body, hit);
    const order =
      posing !== undefined
        ? [bone ?? body]
        : body !== home || level === 'whole'
          ? [body, bone, hit]
          : level === 'bone'
            ? [bone, hit, body]
            : hit === body
              ? [body]
              : [hit, bone, body];
    for (const id of order) if (id !== undefined) out.add(id);
  }
  return [...out];
}

/** One colour of a character, and the shapes that have it. */
export interface Tint {
  color: string;
  parts: Limb[];
}

const WHITE = '#ffffff';

/** The colours that a character is painted with, each one once, the most used first. A shape that has none shows the colours of its mesh. */
export function tintsOf(parts: readonly Limb[]): Tint[] {
  const out = new Map<string, Limb[]>();
  for (const p of parts) {
    const tint = (p.components.MeshRenderer as { tint?: unknown } | undefined)?.tint;
    const color = typeof tint === 'string' ? tint.toLowerCase() : WHITE;
    const same = out.get(color);
    if (same) same.push(p);
    else out.set(color, [p]);
  }
  return [...out].map(([color, list]) => ({ color, parts: list })).sort((a, b) => b.parts.length - a.parts.length);
}

// -- movements ---------------------------------------------------------------------------------------------

/**
 * When a movement has keys: of the whole body, or of one bone (null: the character itself). These are the times that are stored, not rounded ones:
 * a key is moved, deleted and written over by its time, and one that was made faster or slower need not lie on a thousandth of a second.
 */
export const keysOf = (clip: Clip, target?: string | null): number[] =>
  keyTimes(target === undefined ? clip : { ...clip, tracks: clip.tracks.filter((t) => (t.target ?? null) === target) });

/** A time that a hand gives is kept to a thousandth of a second. */
export const tidyTime = (t: number): number => Math.round(t * 1000) / 1000 + 0;

/** The steps that a hand takes along a movement, and the lines that are drawn: round numbers, and at most so many of them. */
export const stepOf = (duration: number, most = 60): number =>
  [0.001, 0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 5, 10, 60].find((s) => duration / s <= most + 0.001) ?? 100;

export const clampTime = (t: number, duration: number): number => Math.max(0, Math.min(duration, t));

/** A time that a hand means: on a key when one is within reach (in seconds), else on a step. */
export function meantTime(t: number, keys: readonly number[], duration: number, reach: number): number {
  let best: number | undefined;
  for (const k of [...keys, 0, duration]) if (Math.abs(k - t) <= reach && (best === undefined || Math.abs(k - t) < Math.abs(best - t))) best = k;
  if (best !== undefined) return clampTime(best, duration);
  const step = stepOf(duration);
  return clampTime(tidyTime(Math.round(t / step) * step), duration);
}

/** The key before (-1) or after (1) a time. In a movement that starts again the search does too. */
export function nextKey(keys: readonly number[], time: number, way: 1 | -1, around: boolean): number | undefined {
  const others = keys.filter((k) => !sameTime(k, time));
  const found = way > 0 ? others.find((k) => k > time) : others.filter((k) => k < time).at(-1);
  return found ?? (around ? (way > 0 ? others[0] : others.at(-1)) : undefined);
}

/** Whether a movement starts again when it is over: at its start (true), backwards ('pingpong') or not at all. */
export const repeats = (clip: Clip): boolean | 'pingpong' => clip.loop ?? true;

/** Where a movement is after it has played for some seconds, and whether it is over. */
export function playedTime(clip: Clip, seconds: number): { time: number; over: boolean } {
  const d = clip.duration;
  const again = repeats(clip);
  if (again === false) return { time: Math.min(seconds, d), over: seconds >= d };
  if (again === true) return { time: seconds % d, over: false };
  const t = seconds % (2 * d);
  return { time: t > d ? 2 * d - t : t, over: false };
}

/** A name for a new movement: `walk`, or `walk-2` when there is one. The command takes letters, digits, `-` and `_`. */
export function clipNameFor(wish: string, taken: Iterable<string>): string {
  const base =
    wish
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[^a-z0-9]+|-+$/g, '')
      .slice(0, 56) || 'movement';
  const all = new Set(taken);
  let name = base;
  for (let n = 2; all.has(name); n++) name = `${base}-${n}`;
  return name;
}

// -- poses --------------------------------------------------------------------------------------------------

type Triple = [number, number, number];
const each = (v: Vec3, f: (n: number, i: number) => number): Triple => [f(v[0], 0), f(v[1], 1), f(v[2], 2)];
const places = (n: number, digits: number): number => Number(n.toFixed(digits)) + 0;

/**
 * The same turn, written with the angles that are nearest to `to`. A turn has two ways to be written (over the shoulder and past it) and each angle may
 * have whole turns more; between two keys the numbers are what moves, so a key has to stay near the ones beside it or the limb goes the long way round.
 */
export function nearestTurn(turn: Vec3, to: Vec3): Triple {
  const near = (v: Vec3): Triple => each(v, (a, i) => a + 360 * Math.round(((to[i] as number) - a) / 360));
  const far = (v: Vec3): number => Math.hypot(...each(v, (a, i) => a - (to[i] as number)));
  const [a, b] = [near(turn), near([180 - turn[0], turn[1] + 180, turn[2] + 180])];
  return far(b) < far(a) - 1e-6 ? b : a;
}

const over = (a: number, b: number): number => (b === 0 ? 1 : a / b);

/** How a bone is posed: what has to happen to it at rest so that it is as `now` says (both seen from what it hangs from). `like`: the angles beside it. */
export function poseBetween(rest: T3, now: T3, like: Vec3 = [0, 0, 0]): Required<Pose> {
  const turn = quatToEuler(qMul(qConjugate(rest.rotation), now.rotation));
  return {
    degrees: each(nearestTurn(turn, like), (n) => places(n, 2)),
    move: each(now.position, (n, i) => places(n - (rest.position[i] as number), 4)),
    scale: each(now.scale, (n, i) => places(over(n, rest.scale[i] as number), 3)),
  };
}

const DEGREES = 180 / Math.PI;

/** The angles of a bone about a time, straight between the keys beside it: which way round it is written, not exactly where it is. */
export function anglesNear(clip: Clip, time: number, target: string | undefined): Triple {
  const at = (property: string): number => {
    const keys = clip.tracks.find((t) => t.target === target && (t.property === property || (property === 'rotation.y' && t.property === 'yaw')))?.keys ?? [];
    const after = keys.findIndex(([t]) => t >= time);
    const [b, a] = [keys[after < 0 ? keys.length - 1 : after], keys[after < 0 ? keys.length - 1 : Math.max(0, after - 1)]];
    if (!a || !b) return 0;
    const k = b[0] === a[0] ? 0 : (time - a[0]) / (b[0] - a[0]);
    return (a[1] + (b[1] - a[1]) * k) * DEGREES;
  };
  return [at('rotation.x'), at('rotation.y'), at('rotation.z')];
}

/** The part of a pose that a tool changes. */
export const changed = (tool: 'move' | 'rotate' | 'scale', pose: Required<Pose>): Pose =>
  tool === 'rotate' ? { degrees: pose.degrees } : tool === 'move' ? { move: pose.move } : { scale: pose.scale };

/** What has a key at a time of a movement: the names of the bones, and null for the character itself. */
export function keyedAt(clip: Clip, time: number): Set<string | null> {
  const at = new Set<string | null>();
  for (const t of twins(clip, time)) for (const { track } of keysAt(clip, t)) at.add(track.target ?? null);
  return at;
}

/** A pose of a whole body, by the names of its bones (null for the character itself). */
export type Poses = ReadonlyMap<string | null, Required<Pose>>;

/** The value that a movement has written down for a time, or undefined. */
function keyAt(clip: Clip, time: number, target: string | undefined, property: string): number | undefined {
  const track = clip.tracks.find((t) => t.target === target && (t.property === property || (property === 'rotation.y' && t.property === 'yaw')));
  return track?.keys.find(([t]) => sameTime(t, time))?.[1];
}

const PARTS = [
  { of: 'degrees', track: 'rotation', unit: DEGREES, digits: 2 },
  { of: 'move', track: 'position', unit: 1, digits: 4 },
  { of: 'scale', track: 'scale', unit: 1, digits: 3 },
] as const;

/**
 * How the character itself and each of its bones stands at a moment of a movement. `world` is where the engine has them, `restOf` how they were put
 * together. A value that has a key at that moment is the one that the key says.
 */
export function posesOf(
  body: Body,
  clip: Clip,
  time: number,
  world: ReadonlyMap<number, T3>,
  parent: T3 | undefined,
  restOf: (id: number) => T3 | undefined,
): Poses {
  const out = new Map<string | null, Required<Pose>>();
  for (const who of [{ id: body.id, name: null, parent: undefined }, ...body.bones]) {
    // Two bones of one name: the movement means the nearest one, which comes first.
    if (out.has(who.name)) continue;
    const [now, rest] = [world.get(who.id), restOf(who.id)];
    if (!now || !rest) continue;
    const target = who.name ?? undefined;
    const local = toLocal3(who.parent === undefined ? parent : world.get(who.parent), now);
    const pose = poseBetween(rest, local, anglesNear(clip, time, target));
    for (const { of, track, unit, digits } of PARTS) {
      const keys = ['x', 'y', 'z'].map((a) => keyAt(clip, time, target, `${track}.${a}`));
      if (keys.some((k) => k !== undefined)) pose[of] = each(pose[of], (n, i) => (keys[i] === undefined ? n : places((keys[i] as number) * unit, digits)));
    }
    out.set(who.name, pose);
  }
  return out;
}

/** A pose of a body, seen in a mirror: left and right change places. */
export const mirroredPoses = (poses: Poses): Poses =>
  new Map(
    [...poses].map(([name, p]) => [
      name === null ? null : swappedSide(name, 'left', 'right'),
      { degrees: mirroredTurn(p.degrees), move: mirroredPoint(p.move), scale: p.scale },
    ]),
  );

/** What `animation3D.setPose` is told, so that a body takes a pose: only bones that it has, each with the angles that fit to the keys beside it. */
export function poseParams(clip: Clip, time: number, poses: Poses, names: ReadonlySet<string>): JsonObject {
  const bones: JsonObject = {};
  let self: JsonObject | undefined;
  for (const [name, p] of poses) {
    if (name !== null && !names.has(name)) continue;
    const degrees = nearestTurn(p.degrees, anglesNear(clip, time, name ?? undefined)).map((n) => places(n, 2));
    const pose: JsonObject = { degrees, move: [...p.move], scale: [...p.scale] };
    if (name === null) self = pose;
    else bones[name] = pose;
  }
  return { bones, ...(self ? { self } : {}) };
}
