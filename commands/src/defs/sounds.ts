/** Sounds: files that are brought in, recipes that are played by the engine itself, and what is known about them. */
import { MAX_SOUND_FILE_BYTES } from '@retro32/protocol/limits';
import { loops, SOUND_GROUPS, type SoundAsset, type SoundGroup, soundSeconds, TONE_SOURCE, type Tone, TUNE_SOURCE, type Tune } from '@retro32/protocol/sound';
import { bytesOfBase64, decodeWav, finish, prepareSoundFile, renderRecipe, SOUND_RATE, SoundFileError, type SoundFileInfo } from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { type Files, fileKind } from '../files.ts';
import type { Json, JsonObject } from '../json.ts';
import { measureSound } from '../sound-measure.ts';
import { presetFor, SOUND_PRESETS, shapedTone } from '../sound-presets.ts';
import { isSoundFile, secondsOf, soundInfoIn, soundInfoOf, soundScripts, soundsOf, soundUses } from '../sounds.ts';
import type { Context } from '../types.ts';
import { ASSET_ID, appendTo, findAsset, list, needTx, obj, str } from './util.ts';

const GROUP = S.enums(
  SOUND_GROUPS,
  'What it belongs to, so that a player can make all of its kind softer. Default effects. Music and ambience start again at their end unless `loop` is false.',
);
const VOLUME = S.num(0, 2, 'How loud it is; default 1.');
const LOOP = S.bool('Whether it starts again at its end.');
const LOOP_FROM = S.num(0, 600, 'Seconds at which it goes on when it starts again: what is before is heard only once.');
const VARY = S.num(0, 0.5, 'By how much of its pitch it is different each time, so that steps and blows do not sound alike: 0.1 is 10 percent up or down.');

/** What an asset says beside where the sound comes from. */
interface Settings {
  group?: SoundGroup;
  volume?: number;
  loop?: boolean;
  loopFrom?: number;
  vary?: number;
}
const SETTINGS = { group: GROUP, volume: VOLUME, loop: LOOP, loopFrom: LOOP_FROM, vary: VARY };
const SETTING_NAMES = ['group', 'volume', 'loop', 'loopFrom', 'vary'] as const;
const settingsIn = (p: Settings): JsonObject => Object.fromEntries(SETTING_NAMES.flatMap((k) => (p[k] === undefined ? [] : [[k, p[k] as Json]])));

const REPLACE = S.bool('Put the sound in the place of the one that the asset has. Its group, volume and the like stay unless they are given.');

const SAFARI = 'Safari plays OGG files from version 18.4 on; MP3 is heard everywhere.';

/** What a sound file is, as results show it. */
const FILE_VIEW = {
  format: S.enums(['wav', 'mp3', 'ogg']),
  channels: S.int(1, 2),
  rate: S.int(1, undefined, 'Samples a second.'),
  codec: S.enums(['vorbis', 'opus']),
};
const fileView = ({ format, channels, rate, codec }: SoundFileInfo): JsonObject => ({
  format,
  channels: Math.min(2, channels),
  rate,
  ...(codec === undefined ? {} : { codec }),
});

/** A path for a sound that no file has yet, made from an asset's id. */
function freePath(files: Files, id: string, ending: string): string {
  for (let n = 1; ; n++) {
    const path = `assets/${id}${n === 1 ? '' : `-${n}`}.${ending}`;
    if (fileKind(path) === 'sound' && !files.has(path)) return path;
  }
}

const assetAt = (ctx: Context, id: string): number => list(ctx.project.assets).findIndex((a) => obj(a)?.id === id);

type Made = { file: Uint8Array; info: SoundFileInfo } | { tone: Tone } | { tune: Tune };

/** Puts a sound into an asset: a new one, or the one that `replace` names. */
function placeSound(
  ctx: Context,
  p: { id: string; replace?: boolean } & Settings,
  made: Made,
): { id: string; source: string; seconds: number; replaced: boolean } {
  const tx = needTx(ctx);
  const at = assetAt(ctx, p.id);
  const old = at < 0 ? undefined : obj(list(ctx.project.assets)[at]);
  if (old && !p.replace)
    throw new CommandError(
      'INVALID_STATE',
      `asset "${p.id}" already exists: give \`replace\`: true to put the sound in the place of the one it has, or choose another id`,
    );
  if (!old && p.replace) findAsset(ctx.project, p.id);
  if (old && old.kind !== 'sound') throw new CommandError('INVALID_STATE', `asset "${p.id}" is of the kind "${String(old.kind)}", not a sound`);

  const was = str(old?.source) ?? '';
  const kept = settingsIn((old ?? {}) as Settings);
  let sound: Partial<SoundAsset>;
  if ('file' in made) {
    // A file of the same kind takes the place of the old one; an asset that shares its file with another one gets a file of its own.
    const mine = was.endsWith(`.${made.info.format}`) && !shared(ctx, was, p.id);
    const source = mine ? was : freePath(ctx.files, p.id, made.info.format);
    sound = { source, seconds: secondsOf(made.info) };
    tx.writeFile(source, made.file);
  } else sound = 'tone' in made ? { source: TONE_SOURCE, tone: made.tone } : { source: TUNE_SOURCE, tune: made.tune };
  const seconds = soundSeconds(sound as SoundAsset);
  // Where the old sound went on is no place in one that is shorter.
  if (p.loopFrom === undefined && Number(kept.loopFrom) >= seconds) delete kept.loopFrom;
  const asset = { id: p.id, kind: 'sound', ...sound, ...kept, ...settingsIn(p) } as unknown as Json;
  if (old) tx.set(`/assets/${at}`, asset);
  else appendTo(tx, 'assets', asset);
  if (was !== sound.source && isSoundFile(was) && tx.files.has(was) && !shared(ctx, was, p.id)) tx.deleteFile(was);
  ctx.describe(`${old ? 'replace' : 'add'} sound "${p.id}"`);
  return { id: p.id, source: sound.source as string, seconds: Math.round(seconds * 1000) / 1000, replaced: old !== undefined };
}

/** Whether another asset has the same file. */
const shared = (ctx: Context, source: string, id: string): boolean => list(ctx.project.assets).some((a) => obj(a)?.source === source && obj(a)?.id !== id);

const PLACED = { id: ASSET_ID, source: S.str({ description: 'The file in the project, or the kind of recipe.' }), seconds: S.num(0), replaced: S.bool() };

export const soundImport = defineCommand<{ id: string; data: string; replace?: boolean } & Settings>({
  name: 'sound.import',
  title: 'Bring in a sound file',
  description:
    'Puts a WAV, MP3 or OGG file into the project (`assets/<id>.wav` and so on) and makes a sound of it. `data` is the file as base64 text. ' +
    `A sound has at most ${MAX_SOUND_FILE_BYTES / 1048576} MB and 10 minutes; a WAV file is made smaller first (16 bits, 32,000 samples a second, one channel if both are the same), and the title and cover picture of an MP3 file are left out. ` +
    'WAV is best for short effects, MP3 for long music and speech, OGG for music that has to loop without a gap. Only bring in what you made or may use; sound.make makes sounds without a file. ' +
    'It is heard when something plays it: the music of a scene (scene.update with `sound`), a SoundSource component, a step of a dialogue, or a script (`audio.play`).',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID, data: S.str({ min: 1, max: Math.ceil(MAX_SOUND_FILE_BYTES / 3) * 4 * 4, description: 'The sound file as base64 text.' }) },
    { ...SETTINGS, replace: REPLACE },
  ),
  result: S.obj({ ...PLACED, bytes: S.int(0) }, { ...FILE_VIEW, note: S.str() }),
  handler: (ctx, p) => {
    const bytes = bytesOfBase64(p.data);
    if (!bytes)
      throw new CommandError('INVALID_PARAMS', '`data` is not base64 text (letters, digits, "+" and "/", with "=" at the end, and nothing around it)');
    let ready: { bytes: Uint8Array; info: SoundFileInfo };
    try {
      ready = prepareSoundFile(bytes);
    } catch (e) {
      if (e instanceof SoundFileError) throw new CommandError('INVALID_PARAMS', e.message);
      throw e;
    }
    const placed = placeSound(ctx, p, { file: ready.bytes, info: ready.info });
    return { ...placed, bytes: ready.bytes.length, ...fileView(ready.info), ...(ready.info.format === 'ogg' ? { note: SAFARI } : {}) };
  },
});

const LISTED = SOUND_PRESETS.map((s) => s.id).join(', ');

export const soundMake = defineCommand<
  { id: string; preset?: string; pitch?: number; length?: number; tone?: JsonObject; tune?: JsonObject; replace?: boolean } & Settings
>({
  name: 'sound.make',
  title: 'Make a sound without a file',
  description:
    'Makes a sound from a recipe that the engine plays itself, so that no file and no licence is needed. Give one of three things. ' +
    `\`preset\`: one that comes with the engine (${LISTED}; sound.presets describes them), for effects also higher or lower with \`pitch\` and longer or shorter with \`length\`. ` +
    '`tone`: up to eight layers of simple waves with a beginning and an end, for effects: {"layers":[{"wave":"square","from":900,"to":300,"fall":0.2}]}. ' +
    '`tune`: music in notes, with instruments (tones that are made for the note C4) and tracks of lines such as "C4 - E4 . | G4,C5 - - x!": a word is one step, "-" holds the note, "." is silence, "," sounds together, "|" is only for the eye, "x" plays a drum as it was made, "!" is louder and "?" softer; t and d are a quarter tone up and down. Shorter tracks start again until the longest is over. ' +
    'project.schema with part "asset" describes every field. Listen to it in numbers with sound.measure.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID },
    {
      preset: S.str({ min: 1, max: 64, description: 'The id of a sound that comes with the engine (sound.presets).' }),
      pitch: S.num(
        0.25,
        4,
        'With an effect from `preset`: how high it is, 2 is an octave higher. To change only how it is played, use `pitch` of audio.play or SoundSource.',
      ),
      length: S.num(0.1, 8, 'With an effect from `preset`: how long it is, 2 is twice as long.'),
      tone: S.free('The recipe of an effect.'),
      tune: S.free('A piece of music in notes.'),
      ...SETTINGS,
      replace: REPLACE,
    },
  ),
  result: S.obj(PLACED),
  examples: [
    { title: 'A sword through the air', params: { id: 'slash', preset: 'slash' } },
    { title: 'A deep, slow explosion', params: { id: 'big-bang', preset: 'explosion', pitch: 0.6, length: 1.8 } },
    {
      title: 'A door bell of two notes',
      params: {
        id: 'doorbell',
        tone: {
          layers: [
            { wave: 'sine', from: 660, fall: 0.6 },
            { wave: 'sine', from: 520, at: 0.4, fall: 1 },
          ],
        },
      },
    },
    {
      title: 'Four bars of music',
      params: {
        id: 'song',
        group: 'music',
        tune: {
          tempo: 120,
          steps: 2,
          instruments: {
            bass: { sustain: true, layers: [{ wave: 'triangle', from: 261.63, fall: 0.08 }] },
            drum: { layers: [{ wave: 'noise', from: 9000, fall: 0.06, low: 3000 }] },
          },
          tracks: [
            { instrument: 'bass', notes: ['A2 - E3 - A2 - G2 - | F2 - C3 - G2 - E2 -'] },
            { instrument: 'drum', volume: 0.5, notes: ['x . x? x'] },
          ],
        },
      },
    },
  ],
  handler: (ctx, p) => {
    const given = (['preset', 'tone', 'tune'] as const).filter((k) => p[k] !== undefined);
    if (given.length !== 1) throw new CommandError('INVALID_PARAMS', 'give one of `preset`, `tone` and `tune`');
    if ((p.pitch !== undefined || p.length !== undefined) && p.preset === undefined)
      throw new CommandError('INVALID_PARAMS', '`pitch` and `length` go with `preset`: a recipe of your own says it itself');
    // A recipe that is wrong is told by the check of the project, which names the place; only what is read here has to be there.
    if (p.tone) return placeSound(ctx, p, { tone: needs(p.tone, 'tone', ['layers']) as unknown as Tone });
    if (p.tune) return placeSound(ctx, p, { tune: needs(p.tune, 'tune', ['tracks']) as unknown as Tune });
    const preset = presetFor(p.preset as string);
    if (!preset) throw new CommandError('NOT_FOUND', `there is no sound "${p.preset}" in the engine; there are ${LISTED}`);
    const settings = { ...(preset.group === 'effects' ? {} : { group: preset.group }), ...preset.with, ...settingsIn(p) } as Settings;
    const call = { id: p.id, ...(p.replace === undefined ? {} : { replace: p.replace }), ...settings };
    if (preset.tone) return placeSound(ctx, call, { tone: p.pitch || p.length ? shapedTone(preset.tone, p) : preset.tone });
    if (p.pitch !== undefined || p.length !== undefined)
      throw new CommandError('INVALID_PARAMS', `"${preset.id}" is a piece in notes: change its tempo and notes instead (project.get shows them)`);
    return placeSound(ctx, call, { tune: preset.tune as Tune });
  },
});

function needs(recipe: JsonObject, what: string, lists: readonly string[]): JsonObject {
  for (const key of lists)
    if (!Array.isArray(recipe[key]) || (recipe[key] as Json[]).some((x) => typeof x !== 'object' || x === null))
      throw new CommandError('INVALID_PARAMS', `\`${what}\` needs "${key}", a list of objects (project.schema with part "asset" describes it)`);
  if (what === 'tune') {
    if (!(typeof recipe.tempo === 'number' && recipe.tempo > 0)) throw new CommandError('INVALID_PARAMS', '`tune` needs "tempo", the beats a minute');
    for (const t of recipe.tracks as JsonObject[])
      if (!Array.isArray(t.notes) || t.notes.some((n) => typeof n !== 'string'))
        throw new CommandError('INVALID_PARAMS', 'every track of `tune` needs "notes", a list of lines');
  }
  return recipe;
}

export const soundPresets = defineCommand<{ group?: SoundGroup }>({
  name: 'sound.presets',
  title: 'List the sounds that come with the engine',
  description:
    'Effects, music and ambiences that come with the engine as recipes, made for it and free to use and change. sound.make puts one into the project. With `group` only those of one kind.',
  scope: 'read',
  noProject: true,
  params: S.obj({}, { group: GROUP }),
  result: S.obj({
    presets: S.arr(S.obj({ id: S.str(), title: S.str(), description: S.str(), group: S.str(), seconds: S.num(0), loops: S.bool() })),
  }),
  handler: (_ctx, p) => ({
    presets: SOUND_PRESETS.filter((s) => p.group === undefined || s.group === p.group).map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      group: s.group,
      seconds: Math.round(soundSeconds(s) * 100) / 100,
      loops: loops({ group: s.group, ...s.with }),
    })),
  }),
});

export const soundList = defineCommand({
  name: 'sound.list',
  title: 'List the sounds',
  description:
    'Lists the sounds of the project: how long they are, what they belong to, where they are used, and what kind of file they are. `unused` names sound files that no asset plays (sound.delete removes one).',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    sounds: S.arr(
      S.obj(
        {
          id: S.str(),
          source: S.str(),
          seconds: S.num(0),
          group: S.str(),
          loops: S.bool(),
          usedBy: S.arr(S.str(), { description: 'At most 20. Scripts are named when they have the id in quotes.' }),
        },
        { volume: S.num(0), vary: S.num(0), loopFrom: S.num(0), bytes: S.int(0), ...FILE_VIEW },
      ),
    ),
    unused: S.arr(S.str()),
  }),
  handler: (ctx) => {
    const sounds = soundsOf(ctx.project);
    const named = new Set(sounds.map((a) => a.source));
    return {
      sounds: sounds.map((a) => {
        const info = isSoundFile(a.source) ? soundInfoIn(ctx.files, a.source) : undefined;
        return {
          id: a.id,
          source: a.source,
          seconds: Math.round(soundSeconds(a) * 1000) / 1000,
          group: a.group ?? 'effects',
          loops: loops(a),
          ...(a.volume === undefined ? {} : { volume: a.volume }),
          ...(a.vary === undefined ? {} : { vary: a.vary }),
          ...(a.loopFrom === undefined ? {} : { loopFrom: a.loopFrom }),
          ...(isSoundFile(a.source) ? { bytes: ctx.files.get(a.source)?.length ?? 0 } : {}),
          ...(info ? fileView(info) : {}),
          usedBy: [...new Set([...soundUses(ctx.project, a.id)].map((u) => u.who)), ...soundScripts(ctx.files, a.id)].slice(0, 20),
        };
      }),
      unused: [...ctx.files.keys()].filter((path) => fileKind(path) === 'sound' && !named.has(path)).sort(),
    };
  },
});

const orNull = (schema: ReturnType<typeof S.num>) => S.oneOf(schema, { type: 'null' });

export const soundSet = defineCommand<{ id: string } & { [K in (typeof SETTING_NAMES)[number]]?: Settings[K] | null }>({
  name: 'sound.set',
  title: 'Change how a sound is played',
  description:
    'Changes the group, the volume, the loop or the variation of a sound, wherever it is played. null takes a value away, so that the default counts. sound.make and sound.import with `replace` change the sound itself.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID }, { group: orNull(GROUP), volume: orNull(VOLUME), loop: orNull(LOOP), loopFrom: orNull(LOOP_FROM), vary: orNull(VARY) }),
  result: S.obj({}),
  examples: [{ title: 'Steps that do not sound alike', params: { id: 'footstep', vary: 0.15 } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset } = findSound(ctx, p.id);
    for (const key of SETTING_NAMES) {
      const value = p[key];
      if (value === null && asset[key] !== undefined) tx.remove(`/assets/${index}/${key}`);
      else if (value !== null && value !== undefined) tx.set(`/assets/${index}/${key}`, value);
    }
    ctx.describe(`change sound "${p.id}"`);
    return {};
  },
});

function findSound(ctx: Context, id: string): { index: number; asset: SoundAsset } {
  const { index, asset } = findAsset(ctx.project, id);
  if (asset.kind !== 'sound') throw new CommandError('INVALID_STATE', `asset "${id}" is of the kind "${String(asset.kind)}", not a sound`);
  return { index, asset: asset as unknown as SoundAsset };
}

export const soundMeasure = defineCommand<{ id: string; parts?: number }>({
  name: 'sound.measure',
  title: 'Listen to a sound in numbers',
  description:
    'Tells what a sound is like for somebody who cannot hear it: how loud it is (in decibels: 0 is as loud as it gets, -20 is soft, -60 is next to nothing), and for each of `parts` pieces of the same length its loudness, its strongest pitch in Hertz (left out for noise) and how bright it is. ' +
    'It measures recipes and WAV files as they are, before `volume`. MP3 and OGG files can only be opened by a browser, so for them the answer has only the length.',
  scope: 'read',
  params: S.obj({ id: ASSET_ID }, { parts: S.int(1, 64, 'Pieces to measure; default 8.') }),
  result: S.obj(
    { seconds: S.num(0) },
    {
      peak: S.num(0, undefined, 'The loudest sample, 1 is the most that can be played.'),
      loudness: S.num(undefined, undefined, 'The loudness of the loudest half second in decibels.'),
      parts: S.arr(S.obj({ at: S.num(0), loudness: S.num() }, { pitch: S.num(0), brightness: S.num(0) })),
    },
  ),
  handler: (ctx, p) => {
    const { asset } = findSound(ctx, p.id);
    let channels: readonly Float32Array[] | undefined;
    let rate = SOUND_RATE;
    if (isSoundFile(asset.source)) {
      try {
        const info = soundInfoOf(ctx.files, asset.source);
        if (info.format === 'wav') ({ channels, rate } = decodeWav(ctx.files.get(asset.source) as Uint8Array));
      } catch (e) {
        if (e instanceof SoundFileError) throw new CommandError('INVALID_STATE', `${asset.source}: ${e.message}`);
        throw e;
      }
    } else channels = finish(renderRecipe(asset, loops(asset)));
    return {
      seconds: Math.round(soundSeconds(asset) * 1000) / 1000,
      ...(channels ? (measureSound(channels, rate, p.parts ?? 8) as unknown as JsonObject) : {}),
    };
  },
});

const SOUND_PATH = S.str({
  pattern: '^assets/[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*){0,5}\\.(wav|mp3|ogg)$',
  max: 128,
  description: 'A sound file, for example assets/door.wav.',
});

export const soundDelete = defineCommand<{ path: string }>({
  name: 'sound.delete',
  title: 'Delete a sound file',
  description: 'Deletes a sound file of the project that no asset plays (`unused` in sound.list). asset.remove removes a sound together with its file.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ path: SOUND_PATH }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (!ctx.files.has(p.path)) throw new CommandError('NOT_FOUND', `there is no sound file "${p.path}"`);
    const users = soundsOf(ctx.project).filter((a) => a.source === p.path);
    if (users.length > 0)
      throw new CommandError('INVALID_STATE', `${p.path} is the sound of ${users.map((u) => `"${u.id}"`).join(', ')}: remove the asset instead`);
    tx.deleteFile(p.path);
    ctx.describe(`delete sound file ${p.path}`);
    return {};
  },
});

export const soundCommands = [soundList, soundPresets, soundMake, soundImport, soundSet, soundMeasure, soundDelete];
