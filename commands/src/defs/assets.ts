/** Assets (art, meshes, scripts as the project lists them) and the script files. */

import { type SoundAsset, soundSeconds, TONE_SOURCE, TUNE_SOURCE } from '@retro32/protocol/sound';
import { declaredNames } from '@retro32/protocol/variables';
import { cutProblem, frameCount, ModelFileError, type Sheet, type SheetFont, SoundFileError, shapeKind } from '@retro32/runtime';
import { importsOf } from '@retro32/scripting/script-imports';
import { BUILTIN_NOTES } from '../builtins.ts';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { fileKind, textFiles, textOf } from '../files.ts';
import { isRObject, type Json, type JsonObject, type RObject } from '../json.ts';
import { isModelFile, modelOf } from '../models.ts';
import { isPictureFile, pictureSizeOf } from '../pictures.ts';
import { isSoundFile, secondsOf, soundInfoOf, soundScripts, soundUses } from '../sounds.ts';
import { sheetUses } from '../story-check.ts';
import type { Context, ScriptDiagnostic } from '../types.ts';
import { ASSET_FIELDS, ASSET_ID, appendTo, detailUses, everyComponents, findAsset, list, needTx, obj, pictureSize, pixelsOf, str } from './util.ts';

const KIND = S.enums(
  ['atlas', 'texture', 'mesh', 'sound', 'script'],
  'atlas: an image cut into frames (sprites); texture: an image for meshes; mesh: 3D geometry; sound: an effect, music or ambience; script: a gameplay script.',
);
const GRID = S.obj(
  { cell: S.tuple(2, S.int(1, 1024), 'Frame size [width, height] in pixels.'), columns: S.int(1, 256), frames: S.int(1, 4096) },
  { origin: S.tuple(2, S.int(0, 4096), 'Where the first frame starts [x, y]; default [0, 0].') },
  { description: 'How an atlas image is cut into frames: frame i is at column i mod columns and row i div columns.' },
);
const RECTS = S.arr(S.tuple(4, S.int(0, 4095)), {
  min: 1,
  max: 4096,
  description: 'Frames cut by hand, instead of a grid: frame i is the i-th rectangle [x, y, width, height] in the pixels of the picture.',
});
const DETAIL = S.obj(
  {
    texture: S.str({ min: 1, max: 64, description: 'The id of the other texture.' }),
    size: S.num(0.01, 1000, 'Metres that it covers, on every side of a thing.'),
  },
  { strength: S.num(0, 1, 'How much of it is seen; default 1.') },
  {
    description:
      'Textures only: another texture that is laid over this one, so that it is not blurred for whoever comes close. From far away nothing is seen of it.',
  },
);

const SCRIPT_PATH = S.str({
  pattern: '^scripts/[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*){0,5}\\.ts$',
  max: 128,
  description: 'A script file, for example scripts/player.ts.',
});
const DIAGNOSTIC = S.obj(
  { code: S.str(), file: S.str(), line: S.int(0), column: S.int(0), message: S.str() },
  { variable: S.str({ description: 'A game variable that has to be declared (variable.set).' }) },
);
const MAX_SCRIPT_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;
const MAX_SCRIPTS = 256;

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/**
 * A picture comes from a PNG file of the project or from a built-in source, a mesh from a built-in source: the project's own rules only check how the name is
 * written, and a source that does not exist, is damaged, or is a mesh where a picture is needed would be a valid project that fails when the game loads. The
 * built-in ones are checked when the host measures them (`services.builtins`).
 */
function checkSource(ctx: Context, id: string, kind: string, source: string, shape?: unknown): void {
  if (kind === 'script') return;
  if (kind === 'sound') {
    secondsIn(ctx, id, source);
    return;
  }
  if (shape !== undefined && !shapeKind(source))
    throw new CommandError('INVALID_PARAMS', `asset "${id}" is made from a shape, which ${source} cannot have: change it with mesh.setGeometry`);
  if (isSoundFile(source))
    throw new CommandError(
      'INVALID_PARAMS',
      `asset "${id}": ${source} is a sound, and ${kind === 'mesh' ? 'a mesh asset needs a mesh' : 'a picture is needed here'}`,
    );
  if (isModelFile(source)) {
    if (kind !== 'mesh') throw new CommandError('INVALID_PARAMS', `asset "${id}": ${source} is a model, and a picture is needed here`);
    jointsIn(ctx, source);
    return;
  }
  if (isPictureFile(source)) {
    if (kind === 'mesh') throw new CommandError('INVALID_PARAMS', `asset "${id}": ${source} is a picture, and a mesh asset needs a mesh`);
    pixelsOf(ctx, source);
    return;
  }
  const builtins = ctx.services.builtins;
  if (!builtins) return;
  const info = builtins.find((b) => b.source === source);
  if (!info)
    throw new CommandError(
      'INVALID_PARAMS',
      `asset "${id}": "${source}" is not a built-in source, nor a picture or a model of the project (assets/<name>.png, assets/<name>.glb); the built-in ones are ${builtins.map((b) => b.source).join(', ')}`,
    );
  const need = kind === 'mesh' ? 'mesh' : 'image';
  if (info.type !== need)
    throw new CommandError(
      'INVALID_PARAMS',
      `asset "${id}": ${source} is a ${info.type}, and ${kind === 'mesh' ? 'a mesh asset needs a mesh' : `${kind === 'atlas' ? 'an atlas' : 'a texture'} needs a picture`}`,
    );
}

/** The bones that a model of the project bends with. */
function jointsIn(ctx: Context, source: string): { joints?: string[] } {
  try {
    const { bones } = modelOf(ctx.files, source);
    return bones.length > 0 ? { joints: bones } : {};
  } catch (e) {
    if (e instanceof ModelFileError) throw new CommandError(ctx.files.has(source) ? 'INVALID_PARAMS' : 'NOT_FOUND', `${source}: ${e.message}`);
    throw e;
  }
}

/** How long the sound file is that an asset names. A recipe is no file: it comes with sound.make. */
function secondsIn(ctx: Context, id: string, source: string): number {
  if (source === TONE_SOURCE || source === TUNE_SOURCE)
    throw new CommandError('INVALID_PARAMS', `asset "${id}": a sound that the engine makes itself comes with its recipe: use sound.make`);
  if (!isSoundFile(source))
    throw new CommandError('INVALID_PARAMS', `asset "${id}": "${source}" is not a sound file of the project (assets/<name>.wav, .mp3 or .ogg)`);
  try {
    return secondsOf(soundInfoOf(ctx.files, source));
  } catch (e) {
    if (e instanceof SoundFileError) throw new CommandError(ctx.files.has(source) ? 'INVALID_PARAMS' : 'NOT_FOUND', `${source}: ${e.message}`);
    throw e;
  }
}

/**
 * Every frame of a sheet lies inside its picture. The project's own rules cannot know a picture's size, so without this a cut that is too big would be a
 * valid project that fails when the game loads. It is checked for the sources whose size the host knows.
 */
function checkCutFits(ctx: Context, id: string, source: string, cut: { grid?: unknown; rects?: unknown }): void {
  const picture = pictureSize(ctx, source);
  const problem = picture && cutProblem(cut as Sheet, picture);
  if (problem) {
    throw new CommandError(
      'INVALID_PARAMS',
      `the frames of asset "${id}" do not fit its picture: ${problem}, and ${source} is ${picture.width}x${picture.height}`,
    );
  }
}

export const assetList = defineCommand<{ kind?: string }>({
  name: 'asset.list',
  title: 'List assets',
  description:
    'Lists the assets of the project. `handle` is the number the engine uses for the asset (its position in the list plus one). For sprite sheets it gives the number of frames and the names of the clips; sprite.get has the rest. For sounds it gives their length; sound.list has the rest.',
  scope: 'read',
  params: S.obj({}, { kind: KIND }),
  result: S.obj({
    assets: S.arr(
      S.obj(
        { id: S.str(), kind: S.str(), source: S.str(), handle: S.int(1) },
        { frames: S.int(1), grid: GRID, clips: S.arr(S.str()), repeat: S.bool(), detail: DETAIL, seconds: S.num(0) },
      ),
    ),
  }),
  handler: (ctx, p) => ({
    assets: list(ctx.project.assets)
      .map((a, i) => ({ a: obj(a), handle: i + 1 }))
      .filter((x): x is { a: NonNullable<typeof x.a>; handle: number } => x.a !== undefined && (p.kind === undefined || x.a.kind === p.kind))
      .map(({ a, handle }) => {
        const clips = Object.keys(obj(a.clips) ?? {});
        return {
          id: str(a.id) ?? '',
          kind: str(a.kind) ?? '',
          source: str(a.source) ?? '',
          handle,
          ...(a.kind === 'atlas' ? { frames: frameCount(a as unknown as Sheet) } : {}),
          ...(a.grid !== undefined ? { grid: a.grid as Json } : {}),
          ...(clips.length > 0 ? { clips } : {}),
          ...(typeof a.repeat === 'boolean' ? { repeat: a.repeat } : {}),
          ...(a.detail !== undefined ? { detail: a.detail as Json } : {}),
          ...(a.kind === 'sound' ? { seconds: Math.round(soundSeconds(a as unknown as SoundAsset) * 1000) / 1000 } : {}),
        };
      }),
  }),
});

export const assetBuiltins = defineCommand({
  name: 'asset.builtins',
  title: 'List the built-in art and meshes',
  description:
    'The art and meshes that come with the engine, which asset kinds each can back, its size, and (for images) the grid that cuts it into frames. ' +
    'Use asset.add with one of these sources; sprite.import brings in a PNG file of your own. The sounds that come with it are in sound.presets.',
  scope: 'read',
  noProject: true,
  params: S.obj({}),
  result: S.obj({
    builtins: S.arr(
      S.obj(
        { source: S.str(), kinds: S.arr(S.str()), description: S.str() },
        {
          type: S.str(),
          width: S.int(1),
          height: S.int(1),
          triangles: S.int(1),
          grid: GRID,
          characters: S.str({ description: 'For letters: the characters that Text2D can write with it.' }),
        },
      ),
    ),
  }),
  handler: (ctx) => {
    const measured = new Map((ctx.services.builtins ?? []).map((b) => [b.source, b]));
    return {
      builtins: BUILTIN_NOTES.map((n) => {
        const m = measured.get(n.source);
        return {
          source: n.source,
          kinds: [...n.kinds],
          description: n.description,
          ...(m ? { type: m.type } : {}),
          ...(m?.width ? { width: m.width, height: m.height ?? 1 } : {}),
          ...(m?.triangles ? { triangles: m.triangles } : {}),
          ...(n.grid ? { grid: { cell: [...n.grid.cell], columns: n.grid.columns, frames: n.grid.frames } } : {}),
          ...(n.font ? { characters: n.font.chars } : {}),
        };
      }),
    };
  },
});

interface CutParams {
  grid?: JsonObject;
  rects?: number[][];
}

export const assetAdd = defineCommand<{ id: string; kind: 'atlas' | 'texture' | 'mesh' | 'sound' | 'script'; source: string; repeat?: boolean } & CutParams>({
  name: 'asset.add',
  title: 'Add an asset',
  description:
    "Adds an asset to the project. A picture comes from a built-in source (see asset.builtins) or from a PNG file that the project has (picture.list; sprite.import brings one in), a mesh from a built-in source or from a model that the project has (model.import brings one in). An atlas without a `grid` (or `rects`, frames cut by hand) gets the built-in's suggested grid (and, for letters, the characters that its frames show), or the whole picture as one frame, and the frames have to fit the picture. " +
    'A sound names a sound file that the project has (sound.import brings one in, sound.make needs none). ' +
    'A script asset names a script file that exists (write it with script.write first, or use script.write with `asset`). Components refer to assets by id.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID, kind: KIND, source: S.str({ min: 1, max: 128 }) },
    { grid: GRID, rects: RECTS, repeat: S.bool('Textures only: repeat (wrap) the image when UVs go past 1; default true.') },
  ),
  result: S.obj({ id: S.str(), handle: S.int(1) }),
  examples: [{ title: 'The built-in hero art as an atlas', params: { id: 'hero', kind: 'atlas', source: 'builtin:hero' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (list(ctx.project.assets).some((a) => obj(a)?.id === p.id)) throw new CommandError('INVALID_STATE', `asset "${p.id}" already exists`);
    checkSource(ctx, p.id, p.kind, p.source);
    let grid = p.grid;
    let font: SheetFont | undefined;
    if (grid && p.rects) throw new CommandError('INVALID_PARAMS', 'give either `grid` or `rects`, not both');
    if (p.kind === 'atlas' && !grid && !p.rects) {
      const note = BUILTIN_NOTES.find((n) => n.source === p.source);
      if (isPictureFile(p.source)) {
        const { width, height } = pixelsOf(ctx, p.source);
        grid = { cell: [width, height], columns: 1, frames: 1 };
      } else if (!note)
        throw new CommandError(
          'INVALID_PARAMS',
          `an atlas needs a grid, and "${p.source}" is not a built-in source with a suggested one (asset.builtins lists them)`,
        );
      else if (!note.grid)
        throw new CommandError('INVALID_PARAMS', `${p.source} has no suggested grid: give a grid yourself ({"cell":[w,h],"columns":n,"frames":n})`);
      else {
        grid = { cell: [...note.grid.cell], columns: note.grid.columns, frames: note.grid.frames };
        font = note.font;
      }
    }
    if (p.kind === 'atlas') checkCutFits(ctx, p.id, p.source, { grid, rects: p.rects });
    if (p.kind === 'script' && !ctx.files.has(p.source)) {
      throw new CommandError(
        'NOT_FOUND',
        `the script file "${p.source}" does not exist: write it first with script.write (or call script.write with "asset": "${p.id}")`,
      );
    }
    const index = appendTo(tx, 'assets', {
      id: p.id,
      kind: p.kind,
      source: p.source,
      ...(grid ? { grid } : {}),
      ...(p.rects ? { rects: p.rects } : {}),
      ...(font ? { font } : {}),
      ...(p.repeat !== undefined ? { repeat: p.repeat } : {}),
      ...(p.kind === 'mesh' && isModelFile(p.source) ? jointsIn(ctx, p.source) : {}),
      ...(p.kind === 'sound' ? { seconds: secondsIn(ctx, p.id, p.source) } : {}),
    } as unknown as Json);
    ctx.describe(`add ${p.kind} asset "${p.id}"`);
    return { id: p.id, handle: index + 1 };
  },
});

export const assetUpdate = defineCommand<{ id: string; source?: string; repeat?: boolean; detail?: JsonObject | false } & CutParams>({
  name: 'asset.update',
  title: 'Change an asset',
  description:
    'Changes the source, the cut (atlases: `grid`, or `rects` for frames cut by hand), `repeat` or `detail` (textures; `detail: false` takes it away) of an asset. A new cut replaces the old one; sprite.slice works one out from the size of the picture. Frames that components use must still exist, the source must be a picture (a file of the project or a built-in) or a mesh as the kind asks, and the frames must lie inside the picture: the change is refused otherwise. The length of a sound file is measured anew. A picture or a sound file that is no longer used stays in the project (picture.delete, sound.delete).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID }, { source: S.str({ min: 1, max: 128 }), grid: GRID, rects: RECTS, repeat: S.bool(), detail: S.oneOf(DETAIL, S.bool()) }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset } = findAsset(ctx.project, p.id);
    if (p.source !== undefined && asset.kind !== 'script') checkSource(ctx, p.id, str(asset.kind) ?? '', p.source, asset.shape);
    if (p.grid && p.rects) throw new CommandError('INVALID_PARAMS', 'give either `grid` or `rects`, not both');
    const cut: { grid?: unknown; rects?: unknown } = p.grid ? { grid: p.grid } : p.rects ? { rects: p.rects } : { grid: asset.grid, rects: asset.rects };
    if (asset.kind === 'atlas') checkCutFits(ctx, p.id, p.source ?? str(asset.source) ?? '', cut);
    if (p.source !== undefined && asset.kind === 'sound') {
      const { tone: _, tune: __, loopFrom, ...rest } = asset;
      const seconds = secondsIn(ctx, p.id, p.source);
      const again = typeof loopFrom === 'number' && loopFrom < seconds ? { loopFrom } : {};
      tx.set(`/assets/${index}`, { ...rest, source: p.source, seconds, ...again } as unknown as Json);
    } else if (p.source !== undefined && asset.kind === 'mesh') {
      const { joints: _, imported: __, ...rest } = asset;
      tx.set(`/assets/${index}`, { ...rest, source: p.source, ...(isModelFile(p.source) ? jointsIn(ctx, p.source) : {}) } as unknown as Json);
    } else if (p.source !== undefined) tx.set(`/assets/${index}/source`, p.source);
    if (p.grid !== undefined) tx.set(`/assets/${index}/grid`, p.grid as Json);
    if (p.rects !== undefined) tx.set(`/assets/${index}/rects`, p.rects);
    if (p.grid !== undefined && asset.rects !== undefined) tx.remove(`/assets/${index}/rects`);
    if (p.rects !== undefined && asset.grid !== undefined) tx.remove(`/assets/${index}/grid`);
    if (p.repeat !== undefined) tx.set(`/assets/${index}/repeat`, p.repeat);
    if (p.detail === false) {
      if (asset.detail !== undefined) tx.remove(`/assets/${index}/detail`);
    } else if (p.detail !== undefined) tx.set(`/assets/${index}/detail`, p.detail as Json);
    ctx.describe(`change asset "${p.id}"`);
    return {};
  },
});

const SOUND_SCRIPTS = S.arr(S.str(), { description: 'For sounds: scripts that have the id in quotes. They are not changed.' });

/** The scripts that may play a sound, for the answer to somebody who takes its name away. */
function namedInScripts(ctx: Context, asset: RObject, id: string): { scripts?: string[] } {
  const scripts = asset.kind === 'sound' ? soundScripts(ctx.files, id) : [];
  return scripts.length > 0 ? { scripts } : {};
}

export const assetRename = defineCommand<{ id: string; to: string }>({
  name: 'asset.rename',
  title: 'Rename an asset',
  description:
    'Gives an asset another id and changes every component (of entities and prefabs), scene, character, dialogue and texture that names it. The asset keeps its place in the list and its handle. A script file keeps its path. Scripts play sounds by their ids and are not changed: `scripts` names those that have the old one in quotes.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, to: ASSET_ID }),
  result: S.obj(
    { updated: S.int(0, undefined, 'How many components, scenes, characters and lines of dialogues were changed with it.') },
    { scripts: SOUND_SCRIPTS },
  ),
  examples: [{ title: 'A better name for the player art', params: { id: 'hero', to: 'player' } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset } = findAsset(ctx.project, p.id);
    if (p.to === p.id) return { updated: 0 };
    if (list(ctx.project.assets).some((a) => obj(a)?.id === p.to)) throw new CommandError('INVALID_STATE', `asset "${p.to}" already exists`);
    // What to change is collected first: the transaction changes the very lists that are read here.
    const places: string[] = [];
    for (const { components, pointer } of everyComponents(ctx.project)) {
      for (const { component, field } of ASSET_FIELDS) if (obj(components[component])?.[field] === p.id) places.push(`${pointer}/${component}/${field}`);
    }
    for (const { pointer } of sheetUses(ctx.project, p.id)) places.push(pointer);
    for (const { pointer } of soundUses(ctx.project, p.id)) if (!places.includes(pointer)) places.push(pointer);
    for (const { pointer } of detailUses(ctx.project, p.id)) places.push(pointer);
    tx.set(`/assets/${index}/id`, p.to);
    for (const at of places) tx.set(at, p.to);
    ctx.describe(`rename asset "${p.id}" to "${p.to}"`);
    return { updated: places.length, ...namedInScripts(ctx, asset, p.id) };
  },
});

export const assetRemove = defineCommand<{ id: string; deleteFile?: boolean }>({
  name: 'asset.remove',
  title: 'Remove an asset',
  description:
    'Removes an asset. Refused (and nothing changes) if a component still uses it: the message names where. Handles of the assets after it move up by one. ' +
    'A picture, a model or a sound file that no other asset uses goes with it. For a script asset the file stays unless `deleteFile` is true. For a sound, `scripts` names the scripts that have its id in quotes and may play it: they need a change.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID }, { deleteFile: S.bool() }),
  result: S.obj({}, { scripts: SOUND_SCRIPTS }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset } = findAsset(ctx.project, p.id);
    tx.remove(`/assets/${index}`);
    const source = str(asset.source);
    if (p.deleteFile && asset.kind === 'script' && source && tx.files.has(source)) {
      refuseImported(ctx, source);
      tx.deleteFile(source);
    }
    if (
      source &&
      (isPictureFile(source) || isModelFile(source) || isSoundFile(source)) &&
      tx.files.has(source) &&
      !list(ctx.project.assets).some((a) => obj(a)?.source === source)
    )
      tx.deleteFile(source);
    ctx.describe(`remove asset "${p.id}"`);
    return namedInScripts(ctx, asset, p.id);
  },
});

const PICTURE_PATH = S.str({
  pattern: '^assets/[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*){0,5}\\.png$',
  max: 128,
  description: 'A picture file, for example assets/hero.png.',
});

const usersOf = (ctx: Context, path: string): string[] =>
  list(ctx.project.assets).flatMap((a) => (obj(a)?.source === path && typeof obj(a)?.id === 'string' ? [String(obj(a)?.id)] : []));

export const pictureList = defineCommand({
  name: 'picture.list',
  title: 'List the picture files',
  description: 'Lists the PNG files of the project with their size and the assets that show them. sprite.import brings a picture in.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    pictures: S.arr(
      S.obj(
        { path: S.str(), bytes: S.int(0), usedBy: S.arr(S.str(), { description: 'Ids of the assets with this picture.' }) },
        { width: S.int(1), height: S.int(1) },
      ),
    ),
  }),
  handler: (ctx) => ({
    pictures: [...ctx.files.keys()]
      .filter((path) => fileKind(path) === 'picture')
      .sort()
      .map((path) => {
        const size = pictureSizeOf(ctx.files, path);
        return {
          path,
          ...(size ? { width: size.width, height: size.height } : {}),
          bytes: ctx.files.get(path)?.length ?? 0,
          usedBy: usersOf(ctx, path),
        };
      }),
  }),
});

export const pictureDelete = defineCommand<{ path: string }>({
  name: 'picture.delete',
  title: 'Delete a picture file',
  description: 'Deletes a PNG file of the project. Refused while an asset shows it (asset.remove removes the asset and its picture).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ path: PICTURE_PATH }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (!ctx.files.has(p.path)) throw new CommandError('NOT_FOUND', `there is no picture "${p.path}"`);
    const users = usersOf(ctx, p.path);
    if (users.length > 0)
      throw new CommandError('INVALID_STATE', `${p.path} is the picture of ${users.map((u) => `"${u}"`).join(', ')}: remove the asset instead`);
    tx.deleteFile(p.path);
    ctx.describe(`delete picture ${p.path}`);
    return {};
  },
});

const scriptsOf = (ctx: Context): { path: string; text: string; asset?: string }[] => {
  const byFile = new Map<string, string>();
  for (const a of list(ctx.project.assets).filter(isRObject))
    if (a.kind === 'script' && typeof a.source === 'string' && typeof a.id === 'string') byFile.set(a.source, a.id);
  return [...textFiles(ctx.files)]
    .filter(([path]) => fileKind(path) === 'script')
    .map(([path, text]) => ({ path, text, ...(byFile.has(path) ? { asset: byFile.get(path) as string } : {}) }));
};

/** Which scripts each script of the project imports from. A name that no script has is left out. */
function importsIn(ctx: Context): Map<string, string[]> {
  const every = scriptsOf(ctx);
  const paths = new Set(every.map((s) => s.path));
  return new Map(every.map((s) => [s.path, importsOf(s.path, s.text).filter((path) => paths.has(path))]));
}

const importersIn = (imports: ReadonlyMap<string, readonly string[]>, path: string): string[] =>
  [...imports].flatMap(([importer, from]) => (from.includes(path) ? [importer] : [])).sort();

/** A script that others import from stays: without it they do not compile. */
function refuseImported(ctx: Context, path: string): void {
  const by = importersIn(importsIn(ctx), path);
  if (by.length > 0) throw new CommandError('INVALID_STATE', `${by.join(', ')} ${by.length === 1 ? 'imports' : 'import'} from ${path}: change that first`);
}

export const scriptList = defineCommand({
  name: 'script.list',
  title: 'List scripts',
  description:
    'Lists the script files of the project, their size, the asset (if any) that registers them, and which of them share code: `imports` are the scripts that one takes something from, `importedBy` those that take something from it.',
  scope: 'read',
  params: S.obj({}),
  result: S.obj({
    scripts: S.arr(S.obj({ path: S.str(), chars: S.int(0), lines: S.int(0) }, { asset: S.str(), imports: S.arr(S.str()), importedBy: S.arr(S.str()) })),
  }),
  handler: (ctx) => {
    const imports = importsIn(ctx);
    return {
      scripts: scriptsOf(ctx).map((s) => {
        const [from, by] = [imports.get(s.path) ?? [], importersIn(imports, s.path)];
        return {
          path: s.path,
          chars: s.text.length,
          lines: s.text.split('\n').length,
          ...(s.asset ? { asset: s.asset } : {}),
          ...(from.length > 0 ? { imports: from } : {}),
          ...(by.length > 0 ? { importedBy: by } : {}),
        };
      }),
    };
  },
});

export const scriptRead = defineCommand<{ path: string }>({
  name: 'script.read',
  title: 'Read a script',
  description: 'Returns the source text of a script file. Use script.list to see which scripts the project has.',
  scope: 'read',
  params: S.obj({ path: SCRIPT_PATH }),
  result: S.obj({ path: S.str(), source: S.str(), chars: S.int(0) }),
  handler: (ctx, p) => {
    const text = textOf(ctx.files, p.path);
    if (text === undefined)
      throw new CommandError(
        'NOT_FOUND',
        `there is no script "${p.path}"; the scripts are: ${
          scriptsOf(ctx)
            .map((s) => s.path)
            .join(', ') || 'none'
        }`,
      );
    return { path: p.path, source: text, chars: text.length };
  },
});

/** Every path that `next` leads to from these ones, and themselves. */
function reached(from: readonly string[], next: (path: string) => readonly string[]): Set<string> {
  const all = new Set(from);
  for (const path of all) for (const more of next(path)) all.add(more);
  return all;
}

/** What the compiler says about the scripts, or about one: then those that import it are looked at too, because a change in it may break them. */
async function diagnose(ctx: Context, only?: string): Promise<{ diagnostics: ScriptDiagnostic[]; checked: number } | undefined> {
  const service = ctx.services.scripts;
  if (!service) return undefined;
  const every = scriptsOf(ctx);
  const imports = importsIn(ctx);
  const asked = only === undefined ? new Set(every.map((s) => s.path)) : reached([only], (path) => importersIn(imports, path));
  // Every script is judged with what it imports.
  const together = reached([...asked], (path) => imports.get(path) ?? []);
  const scripts = every.filter((s) => together.has(s.path));
  const sources = scripts.map((s) => ({
    id:
      s.asset ??
      s.path
        .replace(/^scripts\//, '')
        .replace(/\.ts$/, '')
        .replaceAll('/', '-'),
    file: s.path,
    text: s.text,
    declared: declaredNames(ctx.project),
  }));
  return { diagnostics: (await service.check(sources)).filter((d) => asked.has(d.file) || d.file === '(project)'), checked: asked.size };
}

export const scriptWrite = defineCommand<{ path: string; source: string; asset?: string }>({
  name: 'script.write',
  title: 'Write a script',
  description:
    'Creates or replaces a script file (TypeScript, written against the API that script.getApi returns: a default-exported class that extends Behavior). ' +
    'With `asset` the script is also registered as an asset with that id (created if it does not exist), so entities can use it through the Script component. ' +
    "Scripts can share code: `import { hurt } from './fight'` takes what scripts/fight.ts exports, and a script that is only imported needs no class and no asset. The result lists the compiler's diagnostics for the script, and for those that import it: the file is written either way, so you can fix it with another script.write. At most 256 KiB per script, 1 MiB in all, 256 scripts.",
  scope: 'edit',
  transactional: true,
  params: S.obj({ path: SCRIPT_PATH, source: S.str({ max: MAX_SCRIPT_BYTES }) }, { asset: ASSET_ID }),
  result: S.obj({ path: S.str(), chars: S.int(0), created: S.bool(), diagnostics: S.arr(DIAGNOSTIC) }, { asset: S.str() }),
  examples: [
    {
      title: 'A script that does nothing yet',
      params: { path: 'scripts/player.ts', asset: 'player', source: "import { Behavior } from 'retro32';\nexport default class Player extends Behavior {}\n" },
    },
  ],
  handler: async (ctx, p) => {
    const tx = needTx(ctx);
    if (bytes(p.source) > MAX_SCRIPT_BYTES) throw new CommandError('LIMIT_EXCEEDED', `a script may be at most ${MAX_SCRIPT_BYTES} bytes`);
    const others = scriptsOf(ctx).filter((s) => s.path !== p.path);
    if (others.length + 1 > MAX_SCRIPTS) throw new CommandError('LIMIT_EXCEEDED', `a project may have at most ${MAX_SCRIPTS} scripts`);
    if (others.reduce((n, s) => n + bytes(s.text), 0) + bytes(p.source) > MAX_TOTAL_BYTES)
      throw new CommandError('LIMIT_EXCEEDED', `the scripts of a project may be at most ${MAX_TOTAL_BYTES} bytes together`);
    const created = !ctx.files.has(p.path);
    tx.writeFile(p.path, p.source);
    let asset: string | undefined;
    if (p.asset !== undefined) {
      const existing = list(ctx.project.assets)
        .map(obj)
        .find((a) => a?.id === p.asset);
      if (existing) {
        if (existing.kind !== 'script' || existing.source !== p.path) {
          throw new CommandError(
            'INVALID_STATE',
            `asset "${p.asset}" already exists and is not the script asset for ${p.path}; choose another id or use asset.update`,
          );
        }
      } else appendTo(tx, 'assets', { id: p.asset, kind: 'script', source: p.path });
      asset = p.asset;
    }
    ctx.describe(`${created ? 'create' : 'change'} script ${p.path}`);
    const d = await diagnose(ctx, p.path);
    return { path: p.path, chars: p.source.length, created, ...(asset ? { asset } : {}), diagnostics: (d?.diagnostics ?? []) as unknown as Json[] };
  },
});

export const scriptDelete = defineCommand<{ path: string; removeAsset?: boolean }>({
  name: 'script.delete',
  title: 'Delete a script',
  description:
    'Deletes a script file. Refused if another script imports from it, or if a script asset still names it, unless `removeAsset` removes the asset too (and then the entities that use it must be changed first).',
  scope: 'edit',
  transactional: true,
  params: S.obj({ path: SCRIPT_PATH }, { removeAsset: S.bool() }),
  result: S.obj({}),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    if (!ctx.files.has(p.path)) throw new CommandError('NOT_FOUND', `there is no script "${p.path}"`);
    refuseImported(ctx, p.path);
    if (p.removeAsset) {
      const index = list(ctx.project.assets).findIndex((a) => obj(a)?.kind === 'script' && obj(a)?.source === p.path);
      if (index >= 0) tx.remove(`/assets/${index}`);
    }
    tx.deleteFile(p.path);
    ctx.describe(`delete script ${p.path}`);
    return {};
  },
});

export const scriptValidate = defineCommand<{ path?: string }>({
  name: 'script.validate',
  title: 'Check scripts',
  description:
    "Checks one script and those that import from it, or all of them, with the engine's compiler: types against the script API, and the things scripts may not use (the clock, unseeded random numbers, timers, imports of anything but retro32 and other scripts of the project).",
  scope: 'read',
  params: S.obj({}, { path: SCRIPT_PATH }),
  result: S.obj({ ok: S.bool(), checked: S.int(0), diagnostics: S.arr(DIAGNOSTIC) }),
  handler: async (ctx, p) => {
    if (p.path !== undefined && !ctx.files.has(p.path)) throw new CommandError('NOT_FOUND', `there is no script "${p.path}"`);
    const d = await diagnose(ctx, p.path);
    if (!d) throw new CommandError('NOT_SUPPORTED', 'this host cannot compile scripts');
    return { ok: d.diagnostics.length === 0, checked: d.checked, diagnostics: d.diagnostics as unknown as Json[] };
  },
});

export const scriptGetApi = defineCommand({
  name: 'script.getApi',
  title: 'The script API',
  description:
    'The TypeScript declarations of the `retro32` module that scripts import: Behavior (the base class with its callbacks), world, input, time, rng, math, physics, vars and log. Read this before writing a script.',
  scope: 'read',
  noProject: true,
  params: S.obj({}),
  result: S.obj({ declarations: S.str(), chars: S.int(0) }),
  handler: (ctx) => {
    const text = ctx.services.scriptApi;
    if (text === undefined) throw new CommandError('NOT_SUPPORTED', 'this host does not provide the script API text');
    return { declarations: text, chars: text.length };
  },
});

export const assetCommands = [
  assetList,
  assetBuiltins,
  assetAdd,
  assetUpdate,
  assetRename,
  assetRemove,
  pictureList,
  pictureDelete,
  scriptList,
  scriptRead,
  scriptWrite,
  scriptDelete,
  scriptValidate,
  scriptGetApi,
];
