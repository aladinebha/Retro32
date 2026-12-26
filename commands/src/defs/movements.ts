/**
 * The movements of 3D characters: clips with keys for the turns, places and sizes of bones. They belong to the AnimationPlayer of the character and find
 * the bones by their names. A clip can be written as poses (degrees, one moment for the whole body) or key by key, as the project file has it.
 */

import {
  type Clip,
  clipJson,
  clipsOf,
  keysAt,
  keyTimes,
  mirroredKey,
  namesIn,
  type Pose,
  sameTime,
  type Track,
  twins,
  whoIsMoved,
  withoutKeys,
  withPose,
  withValue,
} from '../characters.ts';
import { usesInCinematics } from '../cinematics.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject } from '../json.ts';
import { pointAt } from '../poses.ts';
import type { Context } from '../types.ts';
import { askCore, BOX, boxOf, CHARACTER_ID, type Character, DEGREES, findCharacter, PLACE } from './skeletons.ts';
import {
  CLIP_NAME,
  ID_PATTERN,
  LOOP,
  LOOP_NOTE,
  needTx,
  obj,
  SCENE_ID,
  SCRIPTS_NOTE,
  scriptsNaming,
  settingsNaming,
  settingsSchema,
  settingsView,
} from './util.ts';

const SECONDS = S.num(0, 3600);
const DURATION = S.num(0.001, 3600, 'Seconds that the clip takes once through.');
const BETWEEN = S.enums(
  ['smooth', 'linear', 'step'],
  'What happens between two keys: smooth goes in a curve without corners, linear straight, step stays at a key until the next one.',
);
const EVENTS = S.arr(S.obj({ time: SECONDS, name: S.str({ pattern: ID_PATTERN }) }), {
  max: 32,
  description: 'Names sent to scripts (`onAnimationEvent`) at a time of the clip.',
});
const PROPERTIES = [
  'position.x',
  'position.y',
  'position.z',
  'rotation',
  'rotation.x',
  'rotation.y',
  'rotation.z',
  'yaw',
  'scale',
  'scale.x',
  'scale.y',
  'scale.z',
];
const TARGET = S.str({ min: 1, max: 128, description: 'The name of a bone, or of another thing below the character; default the character itself.' });
const TRACK = S.obj(
  {
    property: S.enums(PROPERTIES, 'Angles are radians (animation3D.setPose takes degrees). `yaw` is another name for rotation.y; `rotation` is for 2D.'),
    keys: S.arr(S.tuple(2, S.num(), '[seconds, value]'), { max: 1024, description: 'In the order of time. No keys take the track away.' }),
  },
  { target: TARGET },
);
const POSE = S.obj(
  {},
  {
    degrees: { ...DEGREES, description: 'Turned by [x, y, z] degrees from how it is at rest. A limb that hangs down swings forward with a positive x.' },
    move: { ...PLACE, description: 'Moved by [x, y, z] metres from where it is at rest.' },
    scale: S.tuple(3, S.num(0, 1000), 'Stretched along x, y and z, as factors.'),
  },
);
const POSES_OF = (value: Parameters<typeof S.oneOf>[0]) => S.obj({}, {}, { additional: value, description: 'By the name of the bone.' });
const NAMED = { scene: SCENE_ID, entity: CHARACTER_ID, name: CLIP_NAME };

interface Named {
  scene: string;
  entity: number;
  name: string;
}
interface Settings {
  loop?: boolean | 'pingpong';
  next?: string | null;
  over?: string | null;
  interpolation?: 'linear' | 'smooth' | 'step';
  events?: { time: number; name: string }[];
}

const OVER_NOTE =
  'With `over`, the name of a bone, the clip moves only that bone and all that hangs from it, and plays over what the rest of the body does: a wave while the legs walk. `play` starts it beside the other clip, and it ends by itself, or, if it repeats, with `this.entity.animation.stop(name)`.';

const quoted = (names: readonly string[]): string => names.map((n) => `"${n}"`).join(', ');
const PLAYER = 'components/AnimationPlayer';
const round = (n: number): number => Number(n.toFixed(6)) + 0;

/** A track that moves nothing: a clip cannot be without tracks, and one that has just been made has nothing to say yet. */
const STILL: Track = { property: 'position.y', keys: [[0, 0]] };
const isStill = (t: Track): boolean =>
  t.target === undefined && t.property === STILL.property && t.keys.length === 1 && sameTime(t.keys[0]?.[0] ?? 1, 0) && t.keys[0]?.[1] === 0;

/** The clip as the project stores it. */
export function stored(clip: Clip): Json {
  const { loop, ...rest } = clip;
  const tracks = clip.tracks.filter((t) => !isStill(t));
  return clipJson({ ...rest, ...(loop === undefined || loop === true ? {} : { loop }), tracks: tracks.length > 0 ? tracks : [STILL] });
}

function findClip(c: Character, name: string): Clip {
  const clips = clipsOf(obj(c.entity.components));
  const clip = Object.hasOwn(clips, name) ? clips[name] : undefined;
  if (clip) return clip;
  const names = Object.keys(clips);
  throw new CommandError(
    'NOT_FOUND',
    `entity ${c.id} "${String(c.entity.name)}" has no clip "${name}"; ${names.length > 0 ? `its clips are ${quoted(names)}` : 'it has no clips yet (animation3D.create)'}`,
  );
}

/** Everybody that a clip is about to move is there. */
function checkNames(c: Character, names: Iterable<string | undefined>): void {
  const wanted = new Set([...names].filter((n) => n !== undefined));
  const found = whoIsMoved(c.limbs, wanted);
  const missing = [...wanted].filter((n) => !found.has(n));
  if (missing.length === 0) return;
  const bones = c.limbs.filter((l) => l.bone).map((l) => l.name);
  throw new CommandError(
    'NOT_FOUND',
    `nothing below entity ${c.id} "${String(c.entity.name)}" is called ${quoted(missing.slice(0, 5))}; ${bones.length > 0 ? `its bones are ${quoted(bones.slice(0, 40))}` : 'it has no bones yet (skeleton.create)'}`,
  );
}

/** Those names that no clip of the character has yet. When a bone is deleted, its keys stay in the clips, and they may come along into a copy. */
function newNames(c: Character, names: readonly (string | undefined)[]): (string | undefined)[] {
  const had = new Set(Object.values(clipsOf(obj(c.entity.components))).flatMap((clip) => clip.tracks.map((t) => t.target)));
  return names.filter((n) => !had.has(n));
}

/** Whether a clip may play over the others, or with `next` go on with that one. */
function checkOver(c: Character, name: string, over: string | undefined, next: string | null | undefined): void {
  const components = obj(c.entity.components);
  const clips = clipsOf(components);
  if (next != null && next !== name && clips[next]?.over !== undefined)
    throw new CommandError('INVALID_PARAMS', `clip "${next}" plays over the others (it moves "${clips[next].over}"), so no clip goes on with it`);
  if (over === undefined) return;
  checkNames(c, [over]);
  if (next != null) throw new CommandError('INVALID_PARAMS', 'a clip with `over` ends by itself, and the body goes on with what it did: it has no `next`');
  if (obj(components?.AnimationPlayer)?.clip === name)
    throw new CommandError(
      'INVALID_STATE',
      `the character starts with "${name}", so it must be one for the whole body: choose another clip for the start first`,
    );
  const before = Object.keys(clips).find((n) => clips[n]?.next === name);
  if (before !== undefined) throw new CommandError('INVALID_STATE', `clip "${before}" goes on with "${name}", so it must be one for the whole body`);
}

function checkTime(clip: Clip, name: string, time: number): void {
  if (time > clip.duration && !sameTime(time, clip.duration))
    throw new CommandError(
      'INVALID_PARAMS',
      `clip "${name}" is ${clip.duration} s long, and ${time} s is after its end (animation3D.setKeyframes makes it longer)`,
    );
}

const put = (ctx: Context, c: Character, name: string, clip: Clip): void => needTx(ctx).set(`${c.pointer}/${PLAYER}/clips/${name}`, stored(clip));

export const animation3dCreate = defineCommand<
  Named &
    Settings & {
      duration?: number;
      poses?: { time: number; self?: Pose; bones?: Record<string, Pose> }[];
      tracks?: Track[];
      start?: boolean;
    }
>({
  name: 'animation3D.create',
  title: 'Make a movement',
  description:
    'Adds a named clip to a character: how its bones turn over time. Give `poses`, each with a time and the bones that are not at rest then (in degrees), or `tracks` as the project file has them, or neither for a clip that stands still until it gets keys. ' +
    `The entity gets an AnimationPlayer if it has none; scripts play the clip with \`this.entity.animation.play('walk')\`. ${LOOP_NOTE} ${OVER_NOTE} ` +
    'In a clip that starts again, the pose of the start is that of the end too, so it never jumps. It works for any entity with a transform, also without bones and in 2D: a door, a platform, a coin that turns.',
  scope: 'edit',
  transactional: true,
  params: S.obj(NAMED, {
    duration: { ...DURATION, description: 'Seconds that the clip takes once through; default the time of the last pose or key, or 1.' },
    loop: LOOP,
    next: S.str({ pattern: ID_PATTERN, description: 'With `loop` false: the clip that plays after this one.' }),
    over: S.str({ min: 1, max: 128, description: 'The bone that this clip is for.' }),
    interpolation: { ...BETWEEN, description: `${BETWEEN.description as string} Default smooth.` },
    events: EVENTS,
    poses: S.arr(S.obj({ time: SECONDS }, { bones: POSES_OF(POSE), self: { ...POSE, description: 'The character itself.' } }), { min: 1, max: 256 }),
    tracks: S.arr(TRACK, { min: 1, max: 1024 }),
    start: S.bool('The character starts with this clip. The first one it gets is that anyway.'),
  }),
  result: S.obj({ duration: S.num(), keys: S.int(0, undefined, 'How many keys the clip has.') }),
  examples: [
    {
      title: 'A wave of the hand',
      params: {
        scene: 'main',
        entity: 3,
        name: 'wave',
        loop: false,
        next: 'idle',
        poses: [
          { time: 0.3, bones: { 'right arm': { degrees: [0, 0, 150] } } },
          { time: 0.6, bones: { 'right arm': { degrees: [0, 0, 120] } } },
          { time: 0.9, bones: { 'right arm': { degrees: [0, 0, 150] } } },
          { time: 1.3, bones: { 'right arm': { degrees: [0, 0, 0] } } },
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const c = findMover(ctx, p.scene, p.entity);
    const components = obj(c.entity.components);
    const player = obj(components?.AnimationPlayer);
    const clips = clipsOf(components);
    if (Object.hasOwn(clips, p.name))
      throw new CommandError(
        'INVALID_STATE',
        `entity ${p.entity} already has a clip "${p.name}": change it with animation3D.setPose or animation3D.setKeyframes`,
      );
    if (p.poses && p.tracks) throw new CommandError('INVALID_PARAMS', 'give either `poses` or `tracks`, not both');
    const times = [...(p.poses ?? []).map((x) => x.time), ...(p.tracks ?? []).flatMap((t) => t.keys.map(([at]) => at))];
    const last = Math.max(0, ...times);
    let clip: Clip = {
      duration: p.duration ?? (last > 0 ? last : 1),
      ...(p.loop !== undefined ? { loop: p.loop } : {}),
      ...(p.next != null ? { next: p.next } : {}),
      ...(p.over != null ? { over: p.over } : {}),
      interpolation: p.interpolation ?? 'smooth',
      tracks: (p.tracks ?? []).filter((t) => t.keys.length > 0),
      ...(p.events ? { events: p.events } : {}),
    };
    if (p.next != null && !Object.hasOwn(clips, p.next) && p.next !== p.name) findClip(c, p.next);
    checkOver(c, p.name, p.over ?? undefined, p.next);
    checkNames(c, [
      ...(p.poses ?? []).flatMap((x) => Object.keys(x.bones ?? {})),
      ...newNames(
        c,
        clip.tracks.map((t) => t.target),
      ),
    ]);
    for (const pose of [...(p.poses ?? [])].sort((a, b) => a.time - b.time)) {
      checkTime(clip, p.name, pose.time);
      clip = posed(clip, pose.time, pose);
    }
    if (player) {
      put(ctx, c, p.name, clip);
      if (p.start) tx.set(`${c.pointer}/${PLAYER}/clip`, p.name);
    } else tx.set(`${c.pointer}/${PLAYER}`, { clip: p.name, blend: 0.15, clips: { [p.name]: stored(clip) } });
    ctx.describe(`make movement "${p.name}" of entity ${p.entity} in "${p.scene}"`);
    return { duration: clip.duration, keys: clip.tracks.reduce((n, t) => n + t.keys.length, 0) };
  },
});

/** An entity that can be moved: one with bones, or any other with a transform. */
const findMover = (ctx: Context, scene: string, id: number): Character => findCharacter(ctx, scene, id, 'anywhere');

/** A clip with the keys of a pose of the whole body; null takes the keys of a bone away. */
function posed(clip: Clip, time: number, pose: { self?: Pose | null; bones?: Record<string, Pose | null> }): Clip {
  let out = clip;
  for (const [target, of] of [[undefined, pose.self], ...Object.entries(pose.bones ?? {})] as [string | undefined, Pose | null | undefined][]) {
    if (of === undefined) continue;
    out = of === null ? withoutKeys(out, time, new Set([target])) : withPose(out, time, target, of);
  }
  return out;
}

export const animation3dSetPose = defineCommand<Named & { time: number; self?: Pose | null; bones?: Record<string, Pose | null>; clear?: boolean }>({
  name: 'animation3D.setPose',
  title: 'Pose a character at a time of a clip',
  description:
    'Puts keys into a clip that bring bones into a pose at a time: turned (degrees), moved and stretched from how they are at rest. Bones and values that are left out keep the keys they have. A bone that had no keys starts from rest at the start of the clip. ' +
    'null takes the keys of a bone at that time away, and `clear` those of everybody (without a pose, it deletes the moment). In a clip that starts again, its start and its end are one moment: a pose at one of them is at both.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { ...NAMED, time: S.num(0, 3600, 'Seconds into the clip.') },
    {
      bones: POSES_OF(S.oneOf(POSE, { type: 'null' })),
      self: S.oneOf({ ...POSE, description: 'The character itself.' }, { type: 'null' }),
      clear: S.bool('First takes away every key that the clip has at this time.'),
    },
  ),
  result: S.obj({ times: S.arr(S.num(), { description: 'When the clip has keys now, in seconds.' }) }),
  examples: [
    {
      title: 'A step forward with the left leg',
      params: { scene: 'main', entity: 3, name: 'walk', time: 0, bones: { 'left leg': { degrees: [30, 0, 0] }, 'left shin': { degrees: [-5, 0, 0] } } },
    },
  ],
  handler: (ctx, p) => {
    const c = findMover(ctx, p.scene, p.entity);
    const old = findClip(c, p.name);
    if (p.self === undefined && Object.keys(p.bones ?? {}).length === 0 && !p.clear)
      throw new CommandError('INVALID_PARAMS', 'give a pose for `bones` or `self`, or `clear` to take the keys at this time away');
    checkTime(old, p.name, p.time);
    checkNames(
      c,
      Object.entries(p.bones ?? {}).flatMap(([n, of]) => (of === null ? [] : [n])),
    );
    const clip = posed(p.clear ? withoutKeys(old, p.time) : old, Math.min(p.time, old.duration), p);
    put(ctx, c, p.name, clip);
    ctx.describe(`${p.clear && !p.bones && !p.self ? 'delete the pose' : 'pose entity'} ${p.entity} at ${p.time} s of "${p.name}"`);
    return { times: keyTimes(clip).map(round) };
  },
});

export const animation3dSetKeyframes = defineCommand<Named & Settings & { duration?: number; stretch?: boolean; tracks?: Track[] }>({
  name: 'animation3D.setKeyframes',
  title: 'Change a movement key by key',
  description:
    'Changes the tracks of a clip as the project file has them (angles in radians), its length, how it repeats, what follows it, or its events; what is left out stays. Each track you give replaces the one of the same target and property; one without keys goes. ' +
    `With \`stretch\`, a new duration makes the whole movement slower or faster. null removes \`next\` and \`over\`. ${LOOP_NOTE} ${OVER_NOTE}`,
  scope: 'edit',
  transactional: true,
  params: S.obj(NAMED, {
    duration: DURATION,
    stretch: S.bool('With `duration`: moves all keys and events along, so that the movement takes that long.'),
    loop: LOOP,
    next: S.oneOf(S.str({ pattern: ID_PATTERN }), { type: 'null' }),
    over: S.oneOf(S.str({ min: 1, max: 128 }), { type: 'null' }),
    interpolation: BETWEEN,
    events: EVENTS,
    tracks: S.arr(TRACK, { max: 1024 }),
  }),
  result: S.obj({ duration: S.num(), times: S.arr(S.num(), { description: 'When the clip has keys now, in seconds.' }) }),
  examples: [
    { title: 'Twice as fast', params: { scene: 'main', entity: 3, name: 'walk', duration: 0.5, stretch: true } },
    {
      title: 'The head looks around',
      params: {
        scene: 'main',
        entity: 3,
        name: 'idle',
        tracks: [
          {
            target: 'head',
            property: 'rotation.y',
            keys: [
              [0, 0],
              [1, 0.4],
              [2, 0],
            ],
          },
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    const c = findMover(ctx, p.scene, p.entity);
    const old = findClip(c, p.name);
    if ([p.duration, p.loop, p.next, p.over, p.interpolation, p.events, p.tracks].every((v) => v === undefined))
      throw new CommandError('INVALID_PARAMS', 'give at least one of `tracks`, `duration`, `loop`, `next`, `over`, `interpolation` and `events`');
    if (p.stretch && p.duration === undefined) throw new CommandError('INVALID_PARAMS', '`stretch` goes with `duration`');
    const k = p.stretch && p.duration !== undefined ? p.duration / old.duration : 1;
    const moved = (t: number): number => (k === 1 ? t : Math.min(round(t * k), p.duration ?? old.duration));
    const next = p.next !== undefined ? p.next : p.over != null || (p.loop !== undefined && p.loop !== false) ? null : (old.next ?? null);
    const over = p.over !== undefined ? (p.over ?? undefined) : old.over;
    const loop = p.loop ?? old.loop;
    let tracks = old.tracks.map((t) => ({ ...t, keys: t.keys.map(([at, v]): [number, number] => [moved(at), v]) }));
    checkNames(
      c,
      (p.tracks ?? []).flatMap((t) => (t.keys.length > 0 ? [t.target] : [])),
    );
    for (const t of p.tracks ?? []) {
      const at = tracks.findIndex((o) => o.target === t.target && o.property === t.property);
      if (t.keys.length === 0) tracks = tracks.filter((_, i) => i !== at);
      else if (at < 0) tracks = [...tracks, t];
      else tracks[at] = t;
    }
    const { next: _, loop: __, over: ___, ...rest } = old;
    const clip: Clip = {
      ...rest,
      duration: p.duration ?? old.duration,
      ...(loop !== undefined ? { loop } : {}),
      ...(next != null ? { next } : {}),
      ...(over !== undefined ? { over } : {}),
      ...(p.interpolation !== undefined ? { interpolation: p.interpolation } : {}),
      events: p.events ?? (old.events ?? []).map((e) => ({ ...e, time: moved(e.time) })),
      tracks,
    };
    if (p.next != null) findClip(c, p.next);
    if (p.next != null || p.over != null) checkOver(c, p.name, over, next);
    const late = keyTimes(clip).at(-1) ?? 0;
    if (late > clip.duration)
      throw new CommandError(
        'INVALID_PARAMS',
        `clip "${p.name}" has a key at ${round(late)} s, after its end at ${clip.duration} s: \`stretch\` moves the keys along, or take that key away first`,
      );
    put(ctx, c, p.name, clip);
    ctx.describe(`change movement "${p.name}" of entity ${p.entity} in "${p.scene}"`);
    return { duration: clip.duration, times: keyTimes(clip).map(round) };
  },
});

export const animation3dCopyPose = defineCommand<
  Named & { from: number; to: number; toClip?: string; mirror?: boolean; move?: boolean; bones?: string[]; sides?: [string, string] }
>({
  name: 'animation3D.copyPose',
  title: 'Copy a pose to another time',
  description:
    'Copies the keys that a clip has at one time to another time, or into another clip. With `mirror`, left and right change places: the second step of a walk is the first one in the mirror. With `move`, the keys leave the old time.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { ...NAMED, from: S.num(0, 3600, 'Where the keys are, in seconds.'), to: S.num(0, 3600, 'Where they shall be.') },
    {
      toClip: { ...CLIP_NAME, description: 'The clip that gets the keys; default the same one.' },
      mirror: S.bool('Left and right change places.'),
      move: S.bool('Takes the keys away where they were.'),
      bones: S.arr(S.str({ min: 1, max: 128 }), { min: 1, max: 64, description: 'Only the keys of these; default all, also those of the character itself.' }),
      sides: S.tuple(2, S.str({ min: 1, max: 32 }), 'With `mirror`: the words for the two sides in the names; default ["left", "right"].'),
    },
  ),
  result: S.obj({
    keys: S.int(0, undefined, 'How many keys were copied.'),
    times: S.arr(S.num(), { description: 'When the clip that got them has keys now.' }),
  }),
  examples: [{ title: 'The other half of a walk', params: { scene: 'main', entity: 3, name: 'walk', from: 0, to: 0.5, mirror: true } }],
  handler: (ctx, p) => {
    const c = findMover(ctx, p.scene, p.entity);
    const source = findClip(c, p.name);
    const into = p.toClip ?? p.name;
    const target = into === p.name ? source : findClip(c, into);
    const only = p.bones && new Set<string | undefined>(p.bones);
    const keys = keysAt(source, p.from).filter((k) => !only || only.has(k.track.target));
    if (keys.length === 0) {
      const times = keyTimes(source).map((t) => String(round(t)));
      throw new CommandError(
        'NOT_FOUND',
        `clip "${p.name}" has no keys at ${p.from} s${p.bones ? ' for these bones' : ''}; it has keys at ${times.slice(0, 40).join(', ')} s`,
      );
    }
    if (!p.mirror && into === p.name && twins(source, p.from).some((t) => sameTime(t, p.to)))
      throw new CommandError('INVALID_PARAMS', 'the keys are there already: `from` and `to` are the same moment');
    checkTime(target, into, p.to);
    const [left, right] = p.sides ?? ['left', 'right'];
    const copies = keys.map(({ track, value }) =>
      p.mirror ? mirroredKey(track, value, left, right) : { target: track.target, property: track.property, value },
    );
    checkNames(
      c,
      newNames(
        c,
        copies.map((k) => k.target),
      ),
    );
    const rest = p.move ? withoutKeys(source, p.from, new Set(keys.map((k) => k.track.target))) : source;
    if (p.move && into !== p.name) put(ctx, c, p.name, rest);
    let clip = into === p.name ? rest : target;
    for (const k of copies) clip = withValue(clip, Math.min(p.to, clip.duration), k.target, k.property, k.value);
    put(ctx, c, into, clip);
    ctx.describe(
      `${p.move ? 'move' : 'copy'} the pose at ${p.from} s of "${p.name}" to ${p.to} s${into === p.name ? '' : ` of "${into}"`}${p.mirror ? ', mirrored' : ''}`,
    );
    return { keys: copies.length, times: keyTimes(clip).map(round) };
  },
});

/** The settings of the script on the character that name a clip. */
const settingsOf = (ctx: Context, c: Character, name: string) =>
  settingsNaming(
    ctx.project,
    { components: obj(c.entity.components) ?? {}, pointer: `${c.pointer}/components`, who: `entity ${c.id} "${String(c.entity.name)}"` },
    name,
  );

/** Where cinematics play a clip of a character. */
const played = (ctx: Context, p: Named) =>
  [...usesInCinematics(ctx.project)].filter((u) => u.what === 'clip' && u.scene === p.scene && u.entity === p.entity && u.name === p.name);

export const animation3dRename = defineCommand<Named & { to: string }>({
  name: 'animation3D.rename',
  title: 'Rename a movement',
  description:
    'Gives a clip of a character another name, also where the character starts with it, where other clips go on with it, in cinematics, and in the settings of its script. Scripts that play it by name are listed, not changed.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ ...NAMED, to: CLIP_NAME }),
  result: S.obj({ settings: settingsSchema('. They were changed too.'), scripts: S.arr(S.str(), { description: SCRIPTS_NOTE }) }),
  handler: (ctx, p) => {
    const c = findMover(ctx, p.scene, p.entity);
    findClip(c, p.name);
    if (p.to === p.name) return { settings: [], scripts: [] };
    const player = obj(obj(c.entity.components)?.AnimationPlayer);
    const clips = clipsOf(obj(c.entity.components));
    if (Object.hasOwn(clips, p.to)) throw new CommandError('INVALID_STATE', `entity ${p.entity} already has a clip "${p.to}"`);
    // The whole list is written, so the clip keeps its place in it.
    const renamed = Object.entries(clips).map(
      ([name, clip]) => [name === p.name ? p.to : name, clip.next === p.name ? { ...clip, next: p.to } : clip] as const,
    );
    const tx = needTx(ctx);
    tx.set(`${c.pointer}/${PLAYER}/clips`, Object.fromEntries(renamed) as unknown as Json);
    if (player?.clip === p.name) tx.set(`${c.pointer}/${PLAYER}/clip`, p.to);
    const settings = settingsOf(ctx, c, p.name);
    for (const { pointer } of [...settings, ...played(ctx, p)]) tx.set(pointer, p.to);
    ctx.describe(`rename movement "${p.name}" of entity ${p.entity} to "${p.to}"`);
    return { settings: settingsView(settings), scripts: scriptsNaming(ctx, p.name) };
  },
});

export const animation3dDelete = defineCommand<Named>({
  name: 'animation3D.delete',
  title: 'Delete a movement',
  description:
    'Removes a clip from a character. Refused while a cinematic plays it, the character starts with it or another clip goes on with it (the message says so). When it is the only one, the AnimationPlayer goes with it.',
  scope: 'edit',
  transactional: true,
  params: S.obj(NAMED),
  result: S.obj({ settings: settingsSchema(', which is gone. Give them another one.'), scripts: S.arr(S.str(), { description: SCRIPTS_NOTE }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const c = findMover(ctx, p.scene, p.entity);
    findClip(c, p.name);
    const player = obj(obj(c.entity.components)?.AnimationPlayer);
    const clips = clipsOf(obj(c.entity.components));
    const films = [...new Set(played(ctx, p).map((u) => `${u.who} plays it`))];
    if (films.length > 0) throw new CommandError('INVALID_STATE', `clip "${p.name}" is needed: ${films.slice(0, 5).join(', ')}. Give another clip there first`);
    if (Object.keys(clips).length === 1) tx.remove(`${c.pointer}/${PLAYER}`);
    else {
      const users = Object.entries(clips).flatMap(([name, clip]) => (name !== p.name && clip.next === p.name ? [`clip "${name}" goes on with it`] : []));
      if (player?.clip === p.name) users.unshift('the character starts with it');
      if (users.length > 0)
        throw new CommandError('INVALID_STATE', `clip "${p.name}" is needed: ${users.slice(0, 5).join(', ')}. Give another clip there first`);
      tx.remove(`${c.pointer}/${PLAYER}/clips/${p.name}`);
    }
    ctx.describe(`delete movement "${p.name}" of entity ${p.entity} in "${p.scene}"`);
    return { settings: settingsView(settingsOf(ctx, c, p.name)), scripts: scriptsNaming(ctx, p.name) };
  },
});

/** Whether a clip that starts again ends as it began. Whole turns of an angle count as no turn. */
function closes(clip: Clip): boolean {
  return clip.tracks.every((t) => {
    const by = Math.abs((t.keys.at(-1)?.[1] ?? 0) - (t.keys[0]?.[1] ?? 0));
    const turns = t.property.startsWith('rotation') || t.property === 'yaw' ? by / (2 * Math.PI) : 0;
    return by < 0.001 || (turns > 0.5 && Math.abs(turns - Math.round(turns)) < 0.001);
  });
}

export const animation3dPreview = defineCommand<Named & { samples?: number; times?: number[]; bones?: string[] }>({
  name: 'animation3D.preview',
  title: 'See where a movement puts the bones',
  description:
    'Where the bones of a character are at some moments of a clip, in metres from where the character stands, worked out by the engine as in the game: the joint and the end of each bone, and the box around the whole body (its lowest point says whether the feet touch the ground). ' +
    'It also lists the keys, the names that the clip moves, and those that nobody has. The game is not touched.',
  scope: 'read',
  params: S.obj(NAMED, {
    samples: S.int(1, 16, 'How many moments, spread evenly over the clip; default 5.'),
    times: S.arr(SECONDS, { min: 1, max: 16, description: 'The moments themselves, in seconds.' }),
    bones: S.arr(S.str({ min: 1, max: 128 }), { min: 1, max: 64, description: 'Only these bones; default all.' }),
  }),
  result: S.obj(
    {
      duration: S.num(),
      loop: S.any('true, false or "pingpong".'),
      interpolation: S.str(),
      keys: S.arr(S.num(), { description: 'When the clip has keys, in seconds.' }),
      moves: S.arr(S.str(), { description: 'The names that its tracks move; "" is the character itself.' }),
      missing: S.arr(S.str(), { description: 'Names that nobody below the character has: their tracks move nothing.' }),
      poses: S.arr(
        S.obj({ time: S.num(), bones: S.obj({}, {}, { additional: S.obj({ joint: S.tuple(3, S.num()), end: S.tuple(3, S.num()) }) }) }, { bounds: BOX }),
      ),
    },
    {
      closes: S.bool('For a clip that starts again: whether it ends as it begins. If not, it jumps.'),
      next: S.str(),
      over: S.str({
        description: 'The bone that the clip is for: in the game nothing moves but that and what hangs from it, and the poses here show the clip alone.',
      }),
      events: S.arr(S.obj({ time: S.num(), name: S.str() })),
    },
  ),
  handler: async (ctx, p) => {
    const c = findCharacter(ctx, p.scene, p.entity);
    const clip = findClip(c, p.name);
    const n = p.samples ?? 5;
    const times = p.times ?? Array.from({ length: n }, (_, i) => (n === 1 ? 0 : (clip.duration * i) / (n - 1)));
    for (const t of times) checkTime(clip, p.name, t);
    const moments = await askCore(ctx, c, p.name, times);
    if (!moments) throw new CommandError('NOT_SUPPORTED', 'this host has no engine that could work out a pose');
    const names = namesIn({ AnimationPlayer: { clips: { [p.name]: clip } } } as never);
    const found = whoIsMoved(c.limbs, names);
    const bones = c.limbs.filter((l) => l.bone && (!p.bones || p.bones.includes(l.name)));
    const vec = (v: readonly number[]) => v.map((x) => Number(x.toFixed(4)) + 0);
    return {
      duration: clip.duration,
      loop: clip.loop ?? true,
      interpolation: clip.interpolation ?? 'linear',
      ...((clip.loop ?? true) === true ? { closes: closes(clip) } : {}),
      ...(clip.next !== undefined ? { next: clip.next } : {}),
      ...(clip.over !== undefined ? { over: clip.over } : {}),
      ...(clip.events?.length ? { events: clip.events.map((e) => ({ time: e.time, name: e.name })) } : {}),
      keys: keyTimes(clip).map(round),
      moves: [...new Set(clip.tracks.map((t) => t.target ?? ''))],
      missing: [...names].filter((x) => !found.has(x)),
      poses: moments.map((m): JsonObject => {
        const box = boxOf(ctx, c, m);
        return {
          time: round(m.time),
          bones: Object.fromEntries(
            bones.flatMap((l) => {
              const place = m.places.get(l.id);
              const tip = (obj(l.components.Bone)?.tip as unknown as [number, number, number] | undefined) ?? [0, 0, 0];
              return place ? [[l.name, { joint: vec(place.position), end: vec(pointAt(place, tip)) }]] : [];
            }),
          ),
          ...(box ? { bounds: box } : {}),
        };
      }),
    };
  },
});

export const movementCommands = [
  animation3dCreate,
  animation3dSetPose,
  animation3dSetKeyframes,
  animation3dCopyPose,
  animation3dRename,
  animation3dDelete,
  animation3dPreview,
];
