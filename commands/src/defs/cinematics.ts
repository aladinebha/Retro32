/** Cinematics: what there is, and how a whole one or one of its tracks is written. */
import { closest } from '@retro32/protocol/alike';
import { type Cinematic, MAX_CINEMATIC_SECONDS, MAX_CINEMATICS, MAX_TRACK_ITEMS, MAX_TRACKS, TRACK_TYPES, type Track } from '@retro32/protocol/cinematic';
import { cinematicName, cinematicsOf, countItems } from '../cinematics.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { deepEqual, type Json, type JsonObject, type RJson, type RObject } from '../json.ts';
import { everyStoryStep } from '../story-check.ts';
import type { Context } from '../types.ts';
import { appendTo, ENTITY_ID, findScene, ID_PATTERN, list, NAME, needTx, obj, SCENE_ID, scriptsNaming, str } from './util.ts';

const CINEMATIC = S.str({ pattern: ID_PATTERN, description: 'The id of a cinematic: lower-case letters, digits, "-" and "_".' });
const TRACK_ID = S.str({ pattern: ID_PATTERN, description: 'The id of a track, unique in its cinematic.' });
const SECONDS = S.num(0.1, MAX_CINEMATIC_SECONDS, 'How long it is, in seconds.');

const TRACK = S.free(
  `A track: {"id", "type", "name"?} and what its type needs. All times are seconds from the beginning of the cinematic, but the keys of a shot count from the shot. At most ${MAX_TRACK_ITEMS} items. ` +
    'camera: {"shots": [{"time", "name"?, "blend"? (seconds in which the picture goes over from the shot before; without it a cut), "follow"? (an entity id: the places are seen from it), "shake"?: {"strength", "speed"?}, "interpolation"?, "keys": [...]}]}; a key of a 2D game is {"time", "centre": [x, y], "zoom"?, "rotation"?}, one of a 3D game {"time", "eye": [x, y, z], "target": [x, y, z], "fovY"? (degrees), "roll"?}; a 2D + 3D game also says "view": "2d" or "3d". ' +
    'move: {"entity", "interpolation"?, "keys": [{"time", "position"?, "rotation"? (radians; three angles in 3D), "scale"?}]}. ' +
    'clip: {"entity", "items": [{"time", "clip", "speed"?, "blend"?}]}. ' +
    'text: {"entity" (one with Text2D), "speaker"? (another one, for the name), "items": [{"time", "seconds", "who"? (a character of the story), "text"}]}. ' +
    'sound: {"items": [{"time", "sound", "as"?: "sound" | "music" | "ambience", "volume"?, "fade"?, "entity"?}]}; music without "sound" is silence. ' +
    'show: {"entity", "items": [{"time", "visible"}]}. ' +
    'look: {"interpolation"?, "keys": [{"time", "fade"?, "fadeColor"?, "glow"?, "grain"?, "vignette"?, "clearColor"?, "fogColor"?, "fogNear"?, "fogFar"?, "light"?, "sun"?, "ambient"?, "ground"?}]}. ' +
    'event: {"items": [{"time", "type": "event", "name"} or {"time", "type": "set" or "add", "var", "value"}]}. ' +
    '"interpolation" is "smooth" (as if left out), "linear" or "step".',
);

const NEXT = S.obj({ scene: SCENE_ID }, { at: S.str({ min: 1, max: 128, description: 'The name of the thing at which the player comes in.' }) });
const MARKERS = S.arr(S.obj({ time: S.num(0, MAX_CINEMATIC_SECONDS), name: NAME }), {
  max: 100,
  description: 'Moments with a name, for the people who make it.',
});

/** What a cinematic says about itself, apart from its scene and its tracks. */
interface Settings {
  name?: string | null;
  seconds?: number;
  opens?: boolean | null;
  once?: string | null;
  skippable?: boolean | null;
  skipHint?: number | null;
  hud?: boolean | null;
  bars?: number | null;
  next?: { scene: string; at?: string } | null;
  markers?: { time: number; name: string }[] | null;
}

const SETTINGS = {
  name: NAME,
  opens: S.bool('It plays when the game comes into its scene.'),
  once: S.str({ max: 32, description: 'A variable that is true or false. It is set at the end, and after that the cinematic does not open its scene again.' }),
  skippable: S.bool('false: nobody can skip it. Otherwise the first press shows the hint and the second one skips.'),
  skipHint: { ...ENTITY_ID, description: 'An entity that is only seen after the first press, for example a text "Press again to skip".' },
  hud: S.bool('What the game shows on the screen stays there while it plays.'),
  bars: S.num(0, 0.8, 'Black bars above and below: how much of the height they take, both together. 0.2 is a usual size.'),
  next: NEXT,
  markers: MARKERS,
};

function needed(project: RObject, id: string): { index: number; cinematic: Cinematic } {
  const all = cinematicsOf(project);
  const index = all.findIndex((c) => c.id === id);
  const cinematic = all[index];
  if (cinematic) return { index, cinematic };
  const meant = closest(
    id,
    all.map((c) => c.id),
  );
  throw new CommandError(
    'NOT_FOUND',
    `there is no cinematic "${id}"${meant === undefined ? '; cinematic.list shows what there is' : `: did you mean "${meant}"?`}`,
  );
}

function trackAt(c: Cinematic, id: string): number {
  const at = c.tracks.findIndex((t) => t.id === id);
  if (at >= 0) return at;
  throw new CommandError('NOT_FOUND', `${cinematicName(c)} has no track "${id}"; it has ${c.tracks.map((t) => `"${t.id}"`).join(', ') || 'none yet'}`);
}

const byTime = (items: Json | undefined): Json | undefined =>
  Array.isArray(items) ? [...items].sort((a, b) => Number(obj(a)?.time ?? 0) - Number(obj(b)?.time ?? 0)) : items;

/** The track with everything on it in the order of time, so that nobody has to write it in order. */
function inOrder(track: JsonObject): JsonObject {
  const out = { ...track };
  for (const key of ['keys', 'items', 'shots']) if (out[key] !== undefined) out[key] = byTime(out[key]) as Json;
  if (Array.isArray(out.shots))
    out.shots = out.shots.map((s) =>
      obj(s) && (s as JsonObject).keys !== undefined ? { ...(s as JsonObject), keys: byTime((s as JsonObject).keys) as Json } : s,
    );
  return out;
}

/** What plays it: its scene, dialogues, and scripts that have its id in quotes. */
function playersOf(ctx: Context, c: Cinematic): string[] {
  const who = c.opens ? [`the scene "${c.scene}"`] : [];
  for (const { step, dialogue, passage } of everyStoryStep(ctx.project))
    if (step.type === 'cinematic' && step.cinematic === c.id) who.push(`"${passage}" of dialogue "${dialogue}"`);
  return [...new Set(who), ...scriptsNaming(ctx, c.id)];
}

export const cinematicList = defineCommand({
  name: 'cinematic.list',
  title: 'List the cinematics',
  description: 'Lists the scenes that play by themselves, with their length, their tracks and what plays them. cinematic.get reads one as a whole.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    cinematics: S.arr(
      S.obj(
        {
          id: S.str(),
          scene: S.str(),
          seconds: S.num(),
          tracks: S.arr(S.obj({ id: S.str(), type: S.str() }, { name: S.str() })),
          items: S.int(0, undefined, 'How many shots, keys and items there are on all tracks.'),
          playedBy: S.arr(S.str()),
        },
        { name: S.str() },
      ),
    ),
  }),
  handler: (ctx) => ({
    cinematics: cinematicsOf(ctx.project).map((c) => ({
      id: c.id,
      ...(c.name === undefined ? {} : { name: c.name }),
      scene: c.scene,
      seconds: c.seconds,
      tracks: c.tracks.map((t) => ({ id: t.id, type: t.type, ...(t.name === undefined ? {} : { name: t.name }) })),
      items: countItems(c),
      playedBy: playersOf(ctx, c),
    })),
  }),
});

export const cinematicGet = defineCommand<{ id: string }>({
  name: 'cinematic.get',
  title: 'Read a cinematic',
  description: 'The whole cinematic as it stands in the project, with all of its tracks, and what plays it.',
  scope: 'read',
  params: S.obj({ id: CINEMATIC }),
  result: S.obj({ cinematic: S.free(), playedBy: S.arr(S.str()) }),
  handler: (ctx, p) => {
    const { cinematic } = needed(ctx.project, p.id);
    return { cinematic: cinematic as unknown as JsonObject, playedBy: playersOf(ctx, cinematic) };
  },
});

export const cinematicCreate = defineCommand<{ id: string; scene: string; seconds: number; tracks?: JsonObject[] } & Settings>({
  name: 'cinematic.create',
  title: 'Create a cinematic',
  description:
    'Adds a scene that plays by itself: on tracks, with cameras, movements, clips, texts, sounds and events. While it plays, the player and the scripts of the scene stand still. ' +
    'Whoever skips it finds the game exactly as whoever watched it to the end. Without a camera track the camera of the scene is seen. ' +
    'It plays when the game comes into the scene ("opens"), from a dialogue ("[cinematic the-bridge]") or from a script (cinematics.play("the-bridge")).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: CINEMATIC, scene: SCENE_ID, seconds: SECONDS }, { ...SETTINGS, tracks: S.arr(TRACK, { max: MAX_TRACKS }) }),
  result: S.obj({}),
  examples: [
    {
      title: 'Six seconds with two shots, a line of text, and a door that is open afterwards',
      params: {
        id: 'the-bridge',
        scene: 'main',
        seconds: 6,
        opens: true,
        tracks: [
          {
            id: 'camera',
            type: 'camera',
            shots: [
              {
                time: 0,
                keys: [
                  { time: 0, centre: [0, 0] },
                  { time: 3, centre: [80, 0], zoom: 2 },
                ],
              },
              { time: 3, blend: 0.5, keys: [{ time: 0, centre: [200, -40] }] },
            ],
          },
          { id: 'words', type: 'text', entity: 7, items: [{ time: 0.5, seconds: 2, text: 'The bridge was long.' }] },
          { id: 'events', type: 'event', items: [{ time: 5, type: 'set', var: 'bridge_seen', value: true }] },
        ],
      },
    },
  ],
  handler: (ctx, { id, scene, seconds, tracks = [], ...settings }) => {
    const tx = needTx(ctx);
    const all = cinematicsOf(ctx.project);
    if (all.some((c) => c.id === id)) throw new CommandError('INVALID_STATE', `there is a cinematic "${id}" already`);
    if (all.length >= MAX_CINEMATICS) throw new CommandError('LIMIT_EXCEEDED', `a game has at most ${MAX_CINEMATICS} cinematics`);
    findScene(ctx.project, scene);
    const { name, ...rest } = settings;
    appendTo(tx, 'cinematics', { id, ...(name === undefined ? {} : { name }), scene, seconds, ...rest, tracks: tracks.map(inOrder) } as unknown as Json);
    ctx.describe(`create the cinematic "${name ?? id}"`);
    return {};
  },
});

const orNull = (s: Record<string, unknown>) => S.oneOf(s as never, { type: 'null' });

export const cinematicUpdate = defineCommand<{ id: string } & Settings>({
  name: 'cinematic.update',
  title: 'Change the settings of a cinematic',
  description:
    'Changes the length of a cinematic, when it plays, how it is skipped, its bars, its markers and where the game goes on after it. What is left out stays, and null takes it away. Its tracks are written with cinematic.setTrack.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: CINEMATIC }, { seconds: SECONDS, ...Object.fromEntries(Object.entries(SETTINGS).map(([key, s]) => [key, orNull(s)])) }),
  result: S.obj({}),
  examples: [{ title: 'Black bars, and only once', params: { id: 'the-bridge', bars: 0.2, once: 'bridge_seen' } }],
  handler: (ctx, { id, ...given }) => {
    const tx = needTx(ctx);
    const { index, cinematic } = needed(ctx.project, id);
    for (const [key, value] of Object.entries(given)) {
      const at = `/cinematics/${index}/${key}`;
      const old = (cinematic as unknown as RObject)[key];
      const next = key === 'markers' ? (byTime(value as Json) as Json) : (value as Json);
      if (next === null) {
        if (old !== undefined) tx.remove(at);
      } else if (!deepEqual(old, next as RJson)) tx.set(at, next);
    }
    ctx.describe(`change ${cinematicName(cinematic)}`);
    return {};
  },
});

export const cinematicSetTrack = defineCommand<{ id: string; track: JsonObject; before?: string }>({
  name: 'cinematic.setTrack',
  title: 'Add or replace a track of a cinematic',
  description:
    'Writes one track as a whole: a new one, or the one with the same id, which it replaces. The items need not be in order. `before` puts it in front of another track; a new one goes to the end. When two tracks change the same thing, the later one counts.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: CINEMATIC, track: TRACK }, { before: TRACK_ID }),
  result: S.obj({ created: S.bool() }),
  examples: [
    {
      title: 'Somebody walks across the bridge',
      params: {
        id: 'the-bridge',
        track: {
          id: 'walk',
          type: 'move',
          entity: 2,
          interpolation: 'linear',
          keys: [
            { time: 0, position: [0, 0] },
            { time: 4, position: [160, 0] },
          ],
        },
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, cinematic } = needed(ctx.project, p.id);
    const id = str(p.track.id) ?? '';
    if (!new RegExp(ID_PATTERN).test(id)) throw new CommandError('INVALID_PARAMS', 'a track needs an "id": lower-case letters, digits, "-" and "_"');
    if (!(TRACK_TYPES as readonly unknown[]).includes(p.track.type))
      throw new CommandError('INVALID_PARAMS', `the "type" of a track is one of ${TRACK_TYPES.join(', ')}`);
    const track = inOrder(p.track);
    const at = `/cinematics/${index}/tracks`;
    const old = cinematic.tracks.findIndex((t) => t.id === id);
    if (old < 0 && cinematic.tracks.length >= MAX_TRACKS) throw new CommandError('LIMIT_EXCEEDED', `a cinematic has at most ${MAX_TRACKS} tracks`);
    if (p.before !== undefined && p.before !== id) {
      trackAt(cinematic, p.before);
      const rest = cinematic.tracks.filter((t) => t.id !== id);
      const to = rest.findIndex((t) => t.id === p.before);
      tx.set(at, [...rest.slice(0, to), track, ...rest.slice(to)] as unknown as Json);
    } else if (old < 0) tx.insert(`${at}/-`, track);
    else if (!deepEqual(cinematic.tracks[old] as unknown as RJson, track)) tx.set(`${at}/${old}`, track);
    ctx.describe(`${old < 0 ? 'add' : 'change'} the track "${(track as unknown as Track).name ?? id}" of ${cinematicName(cinematic)}`);
    return { created: old < 0 };
  },
});

export const cinematicRemoveTrack = defineCommand<{ id: string; track: string }>({
  name: 'cinematic.removeTrack',
  title: 'Remove a track of a cinematic',
  description: 'Takes a track with everything on it out of a cinematic.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: CINEMATIC, track: TRACK_ID }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const { index, cinematic } = needed(ctx.project, p.id);
    const at = trackAt(cinematic, p.track);
    needTx(ctx).remove(`/cinematics/${index}/tracks/${at}`);
    ctx.describe(`remove the track "${cinematic.tracks[at]?.name ?? p.track}" of ${cinematicName(cinematic)}`);
    return {};
  },
});

export const cinematicDelete = defineCommand<{ id: string }>({
  name: 'cinematic.delete',
  title: 'Delete a cinematic',
  description:
    'Removes a cinematic. Refused (and nothing changes) while a dialogue plays it: the message names where. `scripts` lists the scripts that may play it.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: CINEMATIC }),
  result: S.obj({ scripts: S.arr(S.str(), { description: 'Script files that have the id in quotes and may play it.' }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, cinematic } = needed(ctx.project, p.id);
    const users = [...everyStoryStep(ctx.project)].flatMap(({ step, dialogue, passage }) =>
      step.type === 'cinematic' && step.cinematic === p.id ? [`"${passage}" of dialogue "${dialogue}"`] : [],
    );
    if (users.length > 0)
      throw new CommandError('INVALID_STATE', `${cinematicName(cinematic)} is played by ${[...new Set(users)].slice(0, 3).join(', ')}: change that first`);
    if (list(ctx.project.cinematics).length === 1) tx.remove('/cinematics');
    else tx.remove(`/cinematics/${index}`);
    ctx.describe(`delete ${cinematicName(cinematic)}`);
    return { scripts: scriptsNaming(ctx, p.id) };
  },
});

export const cinematicCommands = [cinematicList, cinematicGet, cinematicCreate, cinematicUpdate, cinematicSetTrack, cinematicRemoveTrack, cinematicDelete];
