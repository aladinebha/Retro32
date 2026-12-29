/**
 * What somebody does to a character and its movements, as commands: each function is one gesture and one change to undo. The timeline, the Inspector and
 * the 3D view share them; they load with the first of those that is needed.
 */
import { type Clip, type JsonObject, keysAt, sameTime, twins } from '@retro32/commands';
import { type Body, bodyOf, clipNameFor, keysOf, mirroredPoses, type Poses, poseParams, repeats } from './character-model.ts';
import { type Edits, namesLeft } from './edit.ts';
import type { EditorHost } from './host.ts';
import { meantTime, nextKey } from './lanes-model.ts';
import { sceneOf } from './project-view.ts';
import { toast } from './toasts.ts';
import type { EditorUi, Posing } from './ui-state.ts';

export interface Studio {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
}

/** The character that is animated, with the movement that is open. */
export interface Open {
  posing: Posing;
  body: Body;
  clip: Clip | undefined;
}

export function openOf({ host, ui }: Pick<Studio, 'host' | 'ui'>): Open | undefined {
  const posing = ui.posing.get();
  const scene = sceneOf(host.project, ui.scene);
  const body = posing && scene && bodyOf(scene, posing.entity, host.project);
  return body && posing ? { posing, body, clip: posing.clip === undefined ? undefined : body.clips[posing.clip] } : undefined;
}

/** The parameters that every command about the open movement starts with. */
const named = (s: Studio, o: Open): JsonObject => ({ scene: s.ui.scene, entity: o.body.id, name: o.posing.clip as string });

// -- moments ---------------------------------------------------------------------------------------------

/** Plays the open movement from the moment that is shown, or stops there. One that plays once and is over starts from the beginning. */
export function togglePlay(s: Pick<Studio, 'host' | 'ui'>): void {
  const o = openOf(s);
  if (!o?.clip) return;
  const over = repeats(o.clip) === false && o.posing.time >= o.clip.duration;
  s.ui.setPosing(
    o.posing.playing
      ? { playing: false, time: meantTime(o.posing.time, keysOf(o.clip), o.clip.duration, 0.02) }
      : { playing: true, ...(over ? { time: 0 } : {}) },
  );
}

/** Goes to the key before (-1) or after (1) the moment that is shown. */
export function goToKey(s: Pick<Studio, 'host' | 'ui'>, way: 1 | -1): void {
  const o = openOf(s);
  if (!o?.clip) return;
  const time = nextKey(keysOf(o.clip), o.posing.time, way, repeats(o.clip) === true);
  if (time !== undefined) s.ui.setPosing({ time, playing: false });
}

// -- keys --------------------------------------------------------------------------------------------------

/** The bone that is selected, by its name; null for the character itself. */
export function selectedBone(s: Pick<Studio, 'ui'>, o: Open): string | null {
  return o.body.bones.find((b) => b.id === s.ui.entity)?.name ?? null;
}

/** Whether the bone (or, with undefined, anybody) has a key at the moment that is shown. */
export function hasKey(o: Open, bone?: string | null): boolean {
  const clip = o.clip;
  if (!clip) return false;
  return twins(clip, o.posing.time).some((t) => keysAt(clip, t).some(({ track }) => bone === undefined || (track.target ?? null) === bone));
}

/** Takes the keys at the moment that is shown away: those of one bone, or of the whole body (undefined). */
export async function deleteKeys(s: Studio, bone?: string | null): Promise<boolean> {
  const o = openOf(s);
  if (!o?.clip) return false;
  if (!hasKey(o, bone)) {
    toast('info', bone === undefined ? 'There is no key at this moment.' : `${bone ?? o.body.name} has no key at this moment.`);
    return false;
  }
  const what: JsonObject = bone === undefined ? { clear: true } : bone === null ? { self: null } : { bones: { [bone]: null } };
  return s.edits.does('animation3D.setPose', { ...named(s, o), time: o.posing.time, ...what });
}

/** Moves the keys of a moment to another one: of one bone, or of the whole body. The moment that is shown goes along. */
export async function moveKeys(s: Studio, from: number, to: number, bone?: string): Promise<boolean> {
  const o = openOf(s);
  if (!o?.clip || sameTime(from, to)) return false;
  const only: JsonObject = bone === undefined ? {} : { bones: [bone] };
  if (!(await s.edits.does('animation3D.copyPose', { ...named(s, o), from, to, move: true, ...only }))) return false;
  s.ui.setPosing({ time: to });
  return true;
}

/** Puts a pose of the whole body at the moment that is shown. */
export async function putPose(s: Studio, poses: Poses, mirror = false): Promise<boolean> {
  const o = openOf(s);
  if (!o?.clip) return false;
  const names = new Set(o.body.bones.map((b) => b.name));
  const params = poseParams(o.clip, o.posing.time, mirror ? mirroredPoses(poses) : poses, names);
  return s.edits.does('animation3D.setPose', { ...named(s, o), time: o.posing.time, ...params });
}

/** Writes the pose that is shown down as keys: of everything that this movement moves. It does not change how the movement looks here. */
export async function keepPose(s: Studio): Promise<boolean> {
  const o = openOf(s);
  const shown = s.ui.posed.get();
  if (!o?.clip || !shown) return false;
  const moved = new Set(o.clip.tracks.map((t) => t.target ?? null));
  return putPose(s, new Map([...shown.poses].filter(([name]) => moved.has(name))));
}

// -- movements -----------------------------------------------------------------------------------------------

/** Makes a movement and opens it: an empty one that repeats, or a copy of the open one. */
export async function newMovement(s: Studio, wish: string, like?: Clip): Promise<boolean> {
  const o = openOf(s);
  if (!o) return false;
  const name = clipNameFor(wish, Object.keys(o.body.clips));
  const tracks = like?.tracks.map((t) => ({ ...t, keys: t.keys.map(([at, v]) => [at, v]) }));
  const copy = like
    ? { duration: like.duration, ...(like.loop === undefined ? {} : { loop: like.loop }), ...(like.interpolation ? { interpolation: like.interpolation } : {}) }
    : { duration: 1 };
  const more = {
    ...(like?.next ? { next: like.next } : {}),
    ...(like?.over ? { over: like.over } : {}),
    ...(like?.events?.length ? { events: like.events } : {}),
    ...(tracks?.length ? { tracks } : {}),
  };
  const params = { scene: s.ui.scene, entity: o.body.id, name, ...copy, ...more } as unknown as JsonObject;
  if (!(await s.edits.does('animation3D.create', params))) return false;
  s.ui.setPosing({ clip: name, time: 0, playing: false });
  return true;
}

/** Changes how long the open movement is (all of it gets slower or faster), how it repeats, what comes after it, or for which bone it is. */
export async function changeMovement(
  s: Studio,
  change: { duration?: number; loop?: boolean | 'pingpong'; next?: string | null; over?: string | null; interpolation?: string },
): Promise<boolean> {
  const o = openOf(s);
  if (!o?.clip) return false;
  const at = o.posing.time / o.clip.duration;
  const params = { ...named(s, o), ...change, ...(change.duration === undefined ? {} : { stretch: true }) };
  if (!(await s.edits.does('animation3D.setKeyframes', params))) return false;
  if (change.duration !== undefined) s.ui.setPosing({ time: meantTime(at * change.duration, keysOf(openOf(s)?.clip ?? o.clip), change.duration, 0.005) });
  return true;
}

export async function renameMovement(s: Studio, wish: string): Promise<boolean> {
  const o = openOf(s);
  if (!o?.clip || o.posing.clip === undefined) return false;
  const others = Object.keys(o.body.clips).filter((n) => n !== o.posing.clip);
  const to = clipNameFor(wish, others);
  if (to === o.posing.clip) return false;
  const time = o.posing.time;
  const r = await s.edits.ask('animation3D.rename', { ...named(s, o), to });
  if (!r) return false;
  s.ui.setPosing({ clip: to, time });
  tellScripts(r, 'plays it by its old name');
  return true;
}

export async function deleteMovement(s: Studio): Promise<boolean> {
  const o = openOf(s);
  if (!o?.clip) return false;
  const name = o.posing.clip as string;
  const r = await s.edits.ask('animation3D.delete', named(s, o));
  if (!r) return false;
  const still = namesLeft(r).owners.length > 0 ? ' The settings of its script name it: choose another movement there.' : '';
  toast('info', `Deleted the movement ${name}.${still}`, { action: { label: 'Undo', run: () => void s.edits.undo() } });
  tellScripts(r, 'plays it');
  return true;
}

/** Gives the open movement to the model of the character, with what it goes on with: whoever has the model has it then. */
export async function shareMovement(s: Studio): Promise<boolean> {
  const o = openOf(s);
  const name = o?.posing.clip;
  if (!o || name === undefined) return false;
  const names = new Set([name]);
  for (const n of names) {
    const next = o.body.clips[n]?.next;
    if (next !== undefined && !o.body.shared.has(next)) names.add(next);
  }
  const r = await s.edits.ask('animation3D.share', { scene: s.ui.scene, entity: o.body.id, names: [...names] });
  if (!r) return false;
  toast('info', `Every figure with the model "${String(r.model)}" can ${[...names].join(' and ')} now.`, {
    action: { label: 'Undo', run: () => void s.edits.undo() },
  });
  return true;
}

/** The character gets the open movement for itself: from then on it can be changed without changing it for the others. */
export const ownMovement = async (s: Studio): Promise<boolean> => {
  const o = openOf(s);
  if (!o || o.posing.clip === undefined) return false;
  return s.edits.does('animation3D.unshare', { scene: s.ui.scene, entity: o.body.id, names: [o.posing.clip] });
};

/** The character starts with the open movement. */
export const startWith = async (s: Studio): Promise<boolean> => {
  const o = openOf(s);
  return o?.clip !== undefined && s.edits.setComponent(o.body.id, 'AnimationPlayer', { clip: o.posing.clip as string });
};

/** Says which scripts name a movement that is not there any more. */
function tellScripts(result: JsonObject, what: string): void {
  const { scripts } = namesLeft(result);
  if (scripts.length > 0) toast('info', `${scripts.slice(0, 3).join(', ')} still ${what}. Change it there too.`);
}
