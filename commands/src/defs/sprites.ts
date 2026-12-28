/**
 * Sprite sheets and their animation clips: how a picture is cut into frames, where the pivot and the solid part of a frame are, and which clips play
 * them. All of it belongs to the atlas asset, so every entity that shows the sheet can use it.
 */

import {
  bytesOfBase64,
  cleanPng,
  clipSeconds,
  cutPicture,
  cutProblem,
  drawnWidths,
  drawPixels,
  encodePng,
  findFrames,
  frameBounds,
  frameCount,
  frameRect,
  type ImageData8,
  layoutClip,
  MAX_CHARACTERS,
  MAX_FRAME_SIDE,
  PICTURE_LIMITS,
  PIXEL_ART_LIMITS,
  PngError,
  type Rect4,
  type Sheet,
  type SheetClip,
  type SheetFont,
} from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { type Files, fileKind } from '../files.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import { isPictureFile, PROJECT_PIXELS, palettePixels, pixelCount, tooManyPixels } from '../pictures.ts';
import { clipUses, sheetUses } from '../story-check.ts';
import type { TileChunk } from '../tiles.ts';
import type { Context } from '../types.ts';
import {
  ASSET_ID,
  appendTo,
  CLIP_NAME,
  everyComponents,
  findAsset,
  ID_PATTERN,
  LOOP,
  LOOP_NOTE,
  list,
  needTx,
  obj,
  pictureSize,
  pixelsOf,
  SCRIPTS_NOTE,
  scriptsNaming,
  settingsNaming,
  settingsSchema,
  settingsView,
  str,
} from './util.ts';

const PIXELS = S.int(0, 4095);
const RECT = S.tuple(4, PIXELS, '[x, y, width, height] in the pixels of the picture.');
const FRAMES = S.arr(S.int(0, 4095), {
  min: 1,
  max: 256,
  description: 'Frame numbers of the sheet, in the order they are shown; a number may come more than once.',
});
const FPS = S.num(0.01, 120, 'Frames per second.');
const EVENTS = S.arr(S.obj({ frame: S.int(0, 255, 'Position in `frames`, from 0.'), name: S.str({ pattern: ID_PATTERN }) }), {
  max: 32,
  description: 'Names sent to scripts (`onAnimationEvent`) when the clip reaches a frame.',
});
const PIVOT = S.tuple(2, S.num(-4096, 4096), "[x, y]: the pixel of the frame that lands on the entity's position.");
const BOUNDS = S.tuple(4, S.num(-4096, 4096), '[x, y, width, height] inside the frame: its solid part.');
const CLIP_VIEW = S.obj(
  { name: S.str(), frames: S.arr(S.int(0)), fps: S.num(), loop: S.any('true, false or "pingpong".'), seconds: S.num() },
  { next: S.str(), events: S.arr(S.obj({ frame: S.int(0), name: S.str() })) },
);

/** The most frames `sprite.get` lists in one call. */
const PAGE = 256;

export function findSheet(project: RObject, id: string): { index: number; asset: RObject; sheet: Sheet } {
  const { index, asset } = findAsset(project, id);
  if (asset.kind !== 'atlas') throw new CommandError('INVALID_PARAMS', `asset "${id}" is a ${String(asset.kind)}, not a sprite sheet (kind "atlas")`);
  return { index, asset, sheet: asset as unknown as Sheet };
}

function findClip(sheet: Sheet, id: string, name: string): SheetClip {
  const clip = sheet.clips && Object.hasOwn(sheet.clips, name) ? sheet.clips[name] : undefined;
  if (!clip) {
    const names = Object.keys(sheet.clips ?? {});
    throw new CommandError(
      'NOT_FOUND',
      `sprite sheet "${id}" has no clip "${name}"; ${names.length > 0 ? `its clips are: ${names.join(', ')}` : 'it has no clips yet'}`,
    );
  }
  return clip;
}

interface Shows {
  who: string;
  scene?: string;
  entity?: number;
  /** Where the owner's components are. */
  pointer: string;
  components: RObject;
  sprite: RObject;
  animator: RObject | undefined;
}

const ownerOf = (u: { who: string; scene?: string; entity?: number }): JsonObject => ({
  who: u.who,
  ...(u.scene !== undefined ? { scene: u.scene, entity: u.entity ?? 0 } : {}),
});

/** The entities and prefabs whose text is written with the letters of a sheet. */
const writtenWith = (project: RObject, id: string) => [...everyComponents(project, 'Text2D')].filter((u) => obj(u.components.Text2D)?.atlas === id);

/** The entities and prefabs that show a sheet, with what their sprite and their animator say. */
function showing(project: RObject, id: string): Shows[] {
  const out: Shows[] = [];
  for (const { components, pointer, who, scene, entity } of everyComponents(project, 'SpriteRenderer')) {
    const sprite = obj(components.SpriteRenderer);
    if (sprite?.atlas !== id) continue;
    out.push({
      who,
      ...(scene !== undefined && entity !== undefined ? { scene, entity } : {}),
      pointer,
      components,
      sprite,
      animator: obj(components.SpriteAnimator),
    });
  }
  return out;
}

/** The animators that start with (or whose own clips go on with) a clip of the sheet: an own clip of the same name hides the sheet's. */
function animatorUses(project: RObject, id: string, name: string): { who: string; pointer: string; member: string }[] {
  const out: { who: string; pointer: string; member: string }[] = [];
  for (const u of showing(project, id)) {
    const own = obj(u.animator?.clips);
    if (!u.animator || (own && Object.hasOwn(own, name))) continue;
    const pointer = `${u.pointer}/SpriteAnimator`;
    if (u.animator.clip === name) out.push({ who: u.who, pointer, member: 'clip' });
    for (const [k, c] of Object.entries(own ?? {})) if (obj(c)?.next === name) out.push({ who: u.who, pointer, member: `clips/${k}/next` });
  }
  return out;
}

/** The settings of scripts that name a clip of the sheet, on whoever shows it. */
const settingUses = (project: RObject, id: string, name: string) =>
  showing(project, id).flatMap((u) => {
    const own = obj(u.animator?.clips);
    return own && Object.hasOwn(own, name) ? [] : settingsNaming(project, u, name);
  });

const clipView = (name: string, c: SheetClip): JsonObject => ({
  name,
  frames: [...c.frames],
  fps: c.fps,
  loop: c.loop ?? true,
  seconds: round(clipSeconds(c)),
  ...(c.next !== undefined ? { next: c.next } : {}),
  ...(c.events?.length ? { events: c.events.map((e) => ({ frame: e.frame, name: e.name })) } : {}),
});

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

export const spriteGet = defineCommand<{ id: string; from?: number; limit?: number }>({
  name: 'sprite.get',
  title: 'Read a sprite sheet',
  description:
    'How a sprite sheet (an atlas asset) is cut into frames, where their pivots and solid parts are, its animation clips, and which entities show it. ' +
    `Lists up to ${PAGE} frames from \`from\` on. \`pivot\` is left out for frames that use the project's default pivot (settings.assetDefaults.spritePivot).`,
  scope: 'read',
  params: S.obj({ id: ASSET_ID }, { from: S.int(0, 4095, 'The first frame to list; default 0.'), limit: S.int(1, PAGE) }),
  result: S.obj(
    {
      id: S.str(),
      source: S.str(),
      cut: S.enums(['grid', 'rects'], 'grid: equal frames that touch; rects: a rectangle for each frame.'),
      frameCount: S.int(1),
      frames: S.arr(
        S.obj(
          { frame: S.int(0), rect: S.tuple(4, S.int(0)) },
          {
            pivot: S.tuple(2, S.num()),
            bounds: S.tuple(4, S.num()),
            own: S.bool('True if the frame has a pivot, bounds or a clip of its own.'),
            clip: S.str({ description: 'The clip it shows as a tile.' }),
          },
        ),
      ),
      clips: S.arr(CLIP_VIEW),
      usedBy: S.arr(
        S.obj(
          { who: S.str() },
          {
            scene: S.str(),
            entity: S.int(1),
            clip: S.str({ description: 'The clip it starts with.' }),
            tiles: S.bool('True for a tile map, whose tiles are frames of this sheet.'),
            text: S.bool('True for a text that is written with it.'),
            story: S.bool('True for a character of the story, or a dialogue that has it as a background.'),
          },
        ),
        { description: 'At most 100 are listed.' },
      ),
    },
    {
      picture: S.obj({ width: S.int(1), height: S.int(1) }),
      columns: S.int(1),
      pivot: S.tuple(2, S.num(), 'For every frame without its own.'),
      bounds: S.tuple(4, S.num(), 'For every frame without its own.'),
      characters: S.str({ description: 'For letters: the character of each frame, in frame order (sprite.setFont).' }),
    },
  ),
  examples: [{ title: 'The frames and clips of a sheet', params: { id: 'hero' } }],
  handler: (ctx, p) => {
    const { asset, sheet } = findSheet(ctx.project, p.id);
    const source = str(asset.source) ?? '';
    const picture = pictureSize(ctx, source);
    const count = frameCount(sheet);
    const from = p.from ?? 0;
    const own = new Set((sheet.frameData ?? []).filter((f) => f.pivot || f.bounds || f.clip).map((f) => f.frame));
    const moving = new Map((sheet.frameData ?? []).map((f) => [f.frame, f.clip]));
    const pivots = new Map((sheet.frameData ?? []).map((f) => [f.frame, f.pivot]));
    const frames: JsonObject[] = [];
    for (let i = from; i < Math.min(count, from + (p.limit ?? PAGE)); i++) {
      const pivot = pivots.get(i) ?? sheet.pivot;
      const bounds = frameBounds(sheet, i);
      const clip = moving.get(i);
      frames.push({
        frame: i,
        rect: [...frameRect(sheet, i)],
        ...(pivot ? { pivot: [...pivot] } : {}),
        ...(bounds ? { bounds: [...bounds] } : {}),
        ...(clip !== undefined ? { clip } : {}),
        ...(own.has(i) ? { own: true } : {}),
      });
    }
    return {
      id: p.id,
      source,
      cut: sheet.grid ? 'grid' : 'rects',
      frameCount: count,
      ...(picture ? { picture } : {}),
      ...(sheet.grid ? { columns: sheet.grid.columns } : {}),
      ...(sheet.pivot ? { pivot: [...sheet.pivot] } : {}),
      ...(sheet.bounds ? { bounds: [...sheet.bounds] } : {}),
      ...(sheet.font ? { characters: sheet.font.chars } : {}),
      frames,
      clips: Object.entries(sheet.clips ?? {}).map(([name, c]) => clipView(name, c)),
      usedBy: [
        ...showing(ctx.project, p.id).map((u) => ({ ...ownerOf(u), ...(typeof u.animator?.clip === 'string' ? { clip: u.animator.clip } : {}) })),
        ...[...everyComponents(ctx.project, 'Tilemap2D')]
          .filter((u) => obj(u.components.Tilemap2D)?.atlas === p.id)
          .map((u) => ({ ...ownerOf(u), tiles: true })),
        ...writtenWith(ctx.project, p.id).map((u) => ({ ...ownerOf(u), text: true })),
        ...[...new Set([...sheetUses(ctx.project, p.id)].map((u) => u.who))].map((who) => ({ who, story: true })),
      ].slice(0, 100),
    };
  },
});

/** The ways to cut a picture, for the commands that do. */
interface CutChoice {
  cell?: [number, number];
  origin?: [number, number];
  spacing?: [number, number];
  frames?: number;
  rects?: [number, number, number, number][];
  find?: { gap?: number };
}

const CUT = {
  cell: S.tuple(2, S.int(1, 1024), 'Frame size [width, height] in pixels.'),
  origin: S.tuple(2, PIXELS, 'With `cell`: where the first frame starts; default [0, 0].'),
  spacing: S.tuple(2, S.int(0, 1024), 'With `cell`: empty pixels between frames [across, down]; default [0, 0].'),
  frames: S.int(1, 4096, 'With `cell`: how many frames to make, when the last row is not full.'),
  rects: S.arr(RECT, { min: 1, max: 4096, description: 'Frames cut by hand: frame i is the i-th rectangle.' }),
  find: S.obj(
    {},
    { gap: S.int(0, 64, 'Parts that are at most this many transparent pixels apart are one picture; default 1.') },
    { description: 'Finds the pictures by themselves: whatever has transparent pixels all around it becomes a frame, row by row and from left to right.' },
  ),
};

interface Cut {
  grid?: Sheet['grid'];
  rects?: readonly Rect4[];
  columns?: number;
  rows?: number;
}

/** Works out a cut and holds it against the picture. `pixels` is asked only when the pictures have to be found. */
function cutFor(p: CutChoice, name: string, size: { width: number; height: number } | undefined, pixels: () => ImageData8): Cut {
  if ([p.cell, p.rects, p.find].filter((c) => c !== undefined).length !== 1)
    throw new CommandError('INVALID_PARAMS', 'give one of `cell` (equal frames), `rects` (frames cut by hand) and `find` (separate pictures)');
  if (!p.cell && (p.origin || p.spacing || p.frames !== undefined)) throw new CommandError('INVALID_PARAMS', '`origin`, `spacing` and `frames` go with `cell`');
  let cut: Cut;
  if (p.cell) {
    if (!size)
      throw new CommandError('NOT_SUPPORTED', `this host does not know the size of the picture of "${name}": give \`rects\`, or a grid with asset.update`);
    try {
      cut = cutPicture(size, {
        cell: p.cell,
        ...(p.origin ? { origin: p.origin } : {}),
        ...(p.spacing ? { spacing: p.spacing } : {}),
        ...(p.frames !== undefined ? { frames: p.frames } : {}),
      });
    } catch (e) {
      throw new CommandError('INVALID_PARAMS', e instanceof Error ? e.message : String(e));
    }
  } else if (p.find) {
    const rects = findFrames(pixels(), p.find);
    if (!rects || rects.length === 0)
      throw new CommandError(
        'INVALID_PARAMS',
        rects
          ? `the picture of "${name}" is empty`
          : `no separate pictures were found in "${name}": it has no transparent pixels, or more than 4096 parts; give \`cell\` or \`rects\``,
      );
    cut = { rects };
  } else cut = { rects: p.rects as readonly Rect4[] };
  const problem = size ? cutProblem({ ...(cut.grid ? { grid: cut.grid } : {}), ...(cut.rects ? { rects: cut.rects } : {}) }, size) : undefined;
  if (problem && size) throw new CommandError('INVALID_PARAMS', `${problem}, and the picture of "${name}" is ${size.width}x${size.height}`);
  return cut;
}

const cutView = (cut: Cut): JsonObject => ({
  frameCount: frameCount(cut as Sheet),
  cut: cut.grid ? 'grid' : 'rects',
  ...(cut.columns !== undefined && cut.rows !== undefined ? { columns: cut.columns, rows: cut.rows } : {}),
});

interface SliceParams extends CutChoice {
  id: string;
  was?: (number | null)[];
}

/**
 * Follows frames that got other numbers (one was deleted, or moved in the order): the frame data goes with its frame, and the clips, the entities and the
 * painted maps of the sheet go on showing the same pictures. A frame that is gone while something shows it stops the change.
 */
function renumber(ctx: Context, id: string, index: number, sheet: Sheet, was: readonly (number | null)[], before: number, count: number): void {
  const tx = needTx(ctx);
  const now = new Map<number, number>();
  for (const [i, old] of was.entries()) {
    if (old === null) continue;
    if (old >= before) throw new CommandError('INVALID_PARAMS', `\`was\` names frame ${old}, and "${id}" had ${before} frames (0 to ${before - 1})`);
    if (now.has(old)) throw new CommandError('INVALID_PARAMS', `\`was\` names frame ${old} twice`);
    now.set(old, i);
  }
  if (was.length !== count) throw new CommandError('INVALID_PARAMS', `\`was\` has ${was.length} entries for ${count} rectangles: give one for each`);
  const moved = (frame: number, who: string): number => {
    const to = now.get(frame);
    if (to === undefined) throw new CommandError('INVALID_STATE', `frame ${frame} is shown by ${who}: show another frame there first`);
    return to;
  };
  const data = (sheet.frameData ?? [])
    .flatMap((f) => (now.has(f.frame) ? [{ ...f, frame: now.get(f.frame) as number }] : []))
    .sort((a, b) => a.frame - b.frame);
  if (sheet.frameData) setOrRemove(ctx, `/assets/${index}/frameData`, data.length > 0 ? (data as unknown as Json) : undefined);
  if (sheet.font) tx.set(`/assets/${index}/font`, reorderFont(id, sheet.font, was) as unknown as Json);
  for (const [name, c] of Object.entries(sheet.clips ?? {})) {
    tx.set(
      `/assets/${index}/clips/${name}/frames`,
      c.frames.map((f) => moved(f, `clip "${name}"`)),
    );
  }
  for (const u of showing(ctx.project, id)) {
    if (typeof u.sprite.frame === 'number') tx.set(`${u.pointer}/SpriteRenderer/frame`, moved(u.sprite.frame, u.who));
    else if (now.get(0) !== 0 && now.has(0)) tx.set(`${u.pointer}/SpriteRenderer/frame`, now.get(0) as number);
    for (const [name, c] of Object.entries(obj(u.animator?.clips) ?? {})) {
      const frames = (c as unknown as SheetClip).frames;
      tx.set(
        `${u.pointer}/SpriteAnimator/clips/${name}/frames`,
        frames.map((f) => moved(f, `clip "${name}" of ${u.who}`)),
      );
    }
  }
  for (const { who, pointer, components } of everyComponents(ctx.project, 'Tilemap2D')) {
    const map = obj(components.Tilemap2D);
    if (map?.atlas !== id) continue;
    for (const [i, { tiles }] of ((map.chunks ?? []) as unknown as readonly TileChunk[]).entries()) {
      const next = tiles.map((t) => (t < 0 ? t : moved(t, `the tiles of ${who}`)));
      if (next.some((t, k) => t !== tiles[k])) tx.set(`${pointer}/Tilemap2D/chunks/${i}/tiles`, next);
    }
  }
}

/** The characters go with their frames. They are written down as one text in frame order, so there can be no frame without one between them. */
function reorderFont(id: string, font: SheetFont, was: readonly (number | null)[]): SheetFont {
  const chars = [...font.chars];
  const order = was.map((old) => (old !== null && old < chars.length ? old : undefined));
  const letters = order.filter((o) => o !== undefined);
  const gap = order.indexOf(undefined);
  if (letters.length === 0) throw new CommandError('INVALID_STATE', `"${id}" would have no letters left: take its font away first (sprite.setFont)`);
  if (gap >= 0 && gap < letters.length) {
    throw new CommandError('INVALID_STATE', `"${id}" is a font, and frame ${gap} would stand between its letters without a character: put it behind them`);
  }
  return { ...font, chars: letters.map((o) => chars[o]).join(''), ...(font.widths ? { widths: letters.map((o) => font.widths?.[o] ?? 0) } : {}) };
}

export const spriteSlice = defineCommand<SliceParams>({
  name: 'sprite.slice',
  title: 'Cut a sprite sheet into frames',
  description:
    'Cuts the picture of a sprite sheet again. Give `cell` (the size of one frame) for equal frames, as many as fit, row by row, with `origin` and `spacing` if the sheet has a border or gaps; ' +
    '`find` for pictures of any size that transparent pixels separate; or `rects` for frames cut by hand. Clips and the pivots of frames that still exist stay as they are; the data of frames that are gone is dropped. ' +
    'Without `was`, whoever shows frame 3 shows the new frame 3 afterwards, painted tile maps too. Refused if a clip, an entity or a tile map uses a frame that would be gone (the message says where), or if a frame lies outside the picture.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID },
    {
      ...CUT,
      was: S.arr(S.oneOf(S.int(0, 4095), { type: 'null' }), {
        min: 1,
        max: 4096,
        description:
          'With `rects`, when frames are deleted, added in between or put in another order: the number each frame had before, or null for a new one. The clips, the frame data, the entities and the tile maps of the sheet are changed to go on showing the same pictures.',
      }),
    },
  ),
  result: S.obj(
    {
      frameCount: S.int(1),
      cut: S.enums(['grid', 'rects']),
      dropped: S.int(0, undefined, 'How many frames lost the pivot or bounds they had of their own, because they are gone.'),
    },
    { columns: S.int(1), rows: S.int(1) },
  ),
  examples: [
    { title: 'Frames of 32 by 32 pixels, as many as fit', params: { id: 'hero', cell: [32, 32] } },
    {
      title: 'Two frames of different sizes',
      params: {
        id: 'hero',
        rects: [
          [0, 0, 32, 32],
          [32, 8, 24, 24],
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, asset, sheet } = findSheet(ctx.project, p.id);
    const source = str(asset.source) ?? '';
    if (p.was && !p.rects) throw new CommandError('INVALID_PARAMS', '`was` goes with `rects`');
    const cut = cutFor(p, p.id, pictureSize(ctx, source), () => pixelsOf(ctx, source));
    const next: Sheet = { ...(cut.grid ? { grid: cut.grid } : {}), ...(cut.rects ? { rects: cut.rects } : {}) };
    // `sheet` is the project as it stands in the transaction: count before it changes.
    const before = frameCount(sheet);
    const at = `/assets/${index}`;
    if (next.grid) {
      if (sheet.rects) tx.remove(`${at}/rects`);
      tx.set(`${at}/grid`, next.grid as unknown as Json);
    } else {
      if (sheet.grid) tx.remove(`${at}/grid`);
      tx.set(`${at}/rects`, next.rects as unknown as Json);
    }
    const count = frameCount(next);
    const had = sheet.frameData ?? [];
    const kept = had.filter((f) => (p.was ? p.was.includes(f.frame) : f.frame < count));
    const dropped = had.length - kept.length;
    if (p.was) renumber(ctx, p.id, index, sheet, p.was, before, count);
    else if (dropped > 0) setOrRemove(ctx, `${at}/frameData`, kept.length > 0 ? (kept as unknown as Json) : undefined);
    ctx.describe(`cut "${p.id}" into ${count} frame${count === 1 ? '' : 's'}`);
    return { ...cutView(cut), dropped };
  },
});

/** A path for a picture that no file has yet, made from an asset's id. */
function freePath(files: Files, id: string): string {
  for (let n = 1; ; n++) {
    const path = `assets/${id.toLowerCase()}${n === 1 ? '' : `-${n}`}.png`;
    if (fileKind(path) === 'picture' && !files.has(path)) return path;
  }
}

/** What the commands that bring a picture in have in common: where it goes. */
interface Placed {
  id: string;
  kind?: 'atlas' | 'texture';
  replace?: boolean;
  repeat?: boolean;
}

const PLACED = {
  kind: S.enums(['atlas', 'texture'], 'atlas (the default): a sprite sheet; texture: a picture for meshes.'),
  repeat: S.bool('Textures only: repeat (wrap) the image when UVs go past 1; default true.'),
  replace: S.bool('Put the picture in the place of the one that the asset has.'),
};

const PLACED_RESULT = S.obj(
  { id: S.str(), source: S.str({ description: 'The file in the project.' }), width: S.int(1), height: S.int(1), replaced: S.bool() },
  { frameCount: S.int(1), cut: S.enums(['grid', 'rects']), columns: S.int(1), rows: S.int(1) },
);

const CUT_KEYS = ['cell', 'origin', 'spacing', 'frames', 'rects', 'find'] as const;

const assetAt = (ctx: Context, id: string): number => list(ctx.project.assets).findIndex((a) => obj(a)?.id === id);

/** Whether the picture becomes a sheet or a texture: what the call says, or what the asset is. */
const kindOf = (ctx: Context, p: Placed): string => p.kind ?? str(obj(list(ctx.project.assets)[assetAt(ctx, p.id)])?.kind) ?? 'atlas';

/** Runs something that reads a picture; a picture that cannot be read is an answer to the caller. */
function readable<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof PngError) throw new CommandError('INVALID_PARAMS', e.message);
    throw e;
  }
}

/** Puts the bytes of a PNG file into the project, and into an asset: a new one, or the one that `replace` names. */
export function placePicture(ctx: Context, p: Placed, bytes: Uint8Array, picture: ImageData8, given: Cut | undefined): JsonObject {
  const tx = needTx(ctx);
  const existing = assetAt(ctx, p.id);
  const old = existing >= 0 ? obj(list(ctx.project.assets)[existing]) : undefined;
  if (old && !p.replace)
    throw new CommandError(
      'INVALID_STATE',
      `asset "${p.id}" already exists: give \`replace\`: true to put the picture in the place of the one it has, or choose another id`,
    );
  if (!old && p.replace) findAsset(ctx.project, p.id);
  const kind = kindOf(ctx, p);
  const a = (k: unknown): string => (k === 'atlas' ? 'an atlas' : `a ${String(k)}`);
  if (old && old.kind !== kind) throw new CommandError('INVALID_STATE', `asset "${p.id}" is ${a(old.kind)}, not ${a(kind)}`);
  if (kind !== 'atlas' && kind !== 'texture') throw new CommandError('INVALID_STATE', `asset "${p.id}" is ${a(kind)}, which has no picture`);
  if (kind === 'atlas' && p.repeat !== undefined) throw new CommandError('INVALID_PARAMS', '`repeat` is for textures');
  const { width, height } = picture;
  if (bytes.length > PICTURE_LIMITS.bytes)
    throw new CommandError('LIMIT_EXCEEDED', `the picture takes ${bytes.length} bytes, and a file has at most ${PICTURE_LIMITS.bytes}`);

  let cut = given;
  if (kind === 'atlas' && !cut && !old) {
    if (width > MAX_FRAME_SIDE || height > MAX_FRAME_SIDE)
      throw new CommandError(
        'INVALID_PARAMS',
        `the picture is ${width}x${height}, and one frame has at most ${MAX_FRAME_SIDE}x${MAX_FRAME_SIDE}: say how to cut it (\`cell\`, \`rects\` or \`find\`)`,
      );
    cut = { grid: { cell: [width, height], columns: 1, frames: 1 }, columns: 1, rows: 1 };
  }
  if (cut && old) {
    // The new cut goes in first, so that nothing is held against the new picture with the old frames.
    const at = `/assets/${existing}`;
    const count = frameCount(cut as Sheet);
    if (cut.grid) {
      if (old.rects !== undefined) tx.remove(`${at}/rects`);
      tx.set(`${at}/grid`, cut.grid as unknown as Json);
    } else {
      if (old.grid !== undefined) tx.remove(`${at}/grid`);
      tx.set(`${at}/rects`, cut.rects as unknown as Json);
    }
    const kept = ((old.frameData as Sheet['frameData']) ?? []).filter((f) => f.frame < count);
    if (old.frameData !== undefined) setOrRemove(ctx, `${at}/frameData`, kept.length > 0 ? (kept as unknown as Json) : undefined);
  }

  const oldSource = str(old?.source) ?? '';
  const source = isPictureFile(oldSource) ? oldSource : freePath(ctx.files, p.id);
  const others = [...ctx.files.keys()].filter((path) => fileKind(path) === 'picture' && path !== source);
  const pixels = pixelCount(ctx.files, others) + palettePixels(ctx.project, ctx.files, { source, pixels: width * height }) + width * height;
  if (pixels > PROJECT_PIXELS) throw new CommandError('LIMIT_EXCEEDED', `with this picture ${tooManyPixels(pixels)}`);
  // Every sheet that shows the file has to fit the new picture.
  for (const a of old ? list(ctx.project.assets) : []) {
    const asset = obj(a);
    if (asset?.kind !== 'atlas' || (asset.id !== p.id && asset.source !== source)) continue;
    const problem = cutProblem(asset as unknown as Sheet, picture);
    if (problem)
      throw new CommandError(
        'INVALID_PARAMS',
        `the frames of "${String(asset.id)}" do not fit the new picture: ${problem}, and it is ${width}x${height}; give a cut with it`,
      );
  }
  tx.writeFile(source, bytes);
  if (old) {
    if (oldSource !== source) tx.set(`/assets/${existing}/source`, source);
    if (p.repeat !== undefined) tx.set(`/assets/${existing}/repeat`, p.repeat);
  } else {
    appendTo(tx, 'assets', {
      id: p.id,
      kind,
      source,
      ...(cut?.grid ? { grid: cut.grid } : {}),
      ...(cut?.rects ? { rects: cut.rects } : {}),
      ...(p.repeat !== undefined ? { repeat: p.repeat } : {}),
    } as unknown as Json);
  }
  ctx.describe(old ? `replace the picture of "${p.id}"` : `bring in picture "${p.id}" (${width}x${height})`);
  return { id: p.id, source, width, height, replaced: old !== undefined, ...(cut ? cutView(cut) : {}) };
}

export const spriteImport = defineCommand<{ data: string } & Placed & CutChoice>({
  name: 'sprite.import',
  title: 'Bring in a picture',
  description:
    'Puts a PNG file into the project (`assets/<id>.png`) and makes a sprite sheet of it, or with `kind` "texture" a texture for meshes. ' +
    `\`data\` is the file as base64 text: at most ${PICTURE_LIMITS.bytes} bytes and ${PICTURE_LIMITS.side} by ${PICTURE_LIMITS.side} pixels. ` +
    'A sheet is cut as sprite.slice does it (`cell`, `rects` or `find`); without a cut the whole picture is one frame. ' +
    'With `replace` the new picture takes the place of the one the asset has: its frames, pivots and clips stay, and have to fit, unless a new cut is given. ' +
    'Only the picture itself is kept: notes, dates, places and colour profiles that the file holds are left out.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID, data: S.str({ min: 1, max: Math.ceil(PICTURE_LIMITS.bytes / 3) * 4, description: 'The PNG file as base64 text.' }) },
    { ...PLACED, ...CUT },
  ),
  result: PLACED_RESULT,
  examples: [
    {
      title: 'A picture of one red pixel',
      params: { id: 'dot', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==' },
    },
  ],
  handler: (ctx, p) => {
    if (kindOf(ctx, p) === 'texture' && CUT_KEYS.some((k) => p[k] !== undefined)) throw new CommandError('INVALID_PARAMS', 'a texture is not cut into frames');
    const bytes = bytesOfBase64(p.data);
    if (!bytes)
      throw new CommandError('INVALID_PARAMS', '`data` is not base64 text (letters, digits, "+" and "/", with "=" at the end, and nothing around it)');
    const { bytes: clean, picture } = readable(() => cleanPng(bytes));
    const cut = CUT_KEYS.some((k) => p[k] !== undefined) ? cutFor(p, p.id, picture, () => picture) : undefined;
    return placePicture(ctx, p, clean, picture, cut);
  },
});

export const spriteDraw = defineCommand<{ palette: Record<string, string>; frames: string[][] } & Placed>({
  name: 'sprite.draw',
  title: 'Draw a picture as text',
  description:
    'Draws pixel art from text and puts it into the project as a sprite sheet (or with `kind` "texture" as a texture for meshes): every character of a line is one pixel, ' +
    `and \`palette\` gives its colour; a dot and a space are clear. Every frame is a list of lines, and all frames have the same size, at most ${PIXEL_ART_LIMITS.side} pixels on a side. ` +
    'The sheet is cut into these frames, in this order. With `replace` the drawing takes the place of the picture the asset has: pivots and clips stay, and have to fit the new frames.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    {
      id: ASSET_ID,
      palette: {
        type: 'object',
        additionalProperties: S.str({ pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$' }),
        minProperties: 1,
        maxProperties: 256,
        description: 'The colour of each character: {"r": "#e04040"}. "#rrggbbaa" sets how solid it is.',
      },
      frames: S.arr(S.arr(S.str({ max: PIXEL_ART_LIMITS.side * 2 }), { min: 1, max: PIXEL_ART_LIMITS.side }), {
        min: 1,
        max: PIXEL_ART_LIMITS.frames,
        description: 'The frames, each a list of lines from top to bottom.',
      }),
    },
    PLACED,
  ),
  result: PLACED_RESULT,
  examples: [
    {
      title: 'A coin of two frames',
      params: {
        id: 'coin',
        palette: { o: '#a86810', y: '#f8c830', w: '#fff8c0' },
        frames: [
          ['.oo.', 'owyo', 'oyyo', '.oo.'],
          ['.oo.', '.oo.', '.oo.', '.oo.'],
        ],
      },
    },
  ],
  handler: (ctx, p) => {
    let drawn: ReturnType<typeof drawPixels>;
    try {
      drawn = drawPixels({ palette: p.palette, frames: p.frames });
    } catch (e) {
      throw new CommandError('INVALID_PARAMS', e instanceof Error ? e.message : String(e));
    }
    const { picture, cell, columns, frames } = drawn;
    if (kindOf(ctx, p) === 'texture' && frames > 1) throw new CommandError('INVALID_PARAMS', 'a texture has one frame');
    const rows = Math.ceil(frames / columns);
    const cut = kindOf(ctx, p) === 'texture' ? undefined : { grid: { cell, columns, frames }, columns, rows };
    return placePicture(ctx, p, encodePng(picture), picture, cut);
  },
});

export function setOrRemove(ctx: Context, pointer: string, value: Json | undefined): void {
  const tx = needTx(ctx);
  if (value !== undefined) tx.set(pointer, value);
  else if (tx.get(pointer) !== undefined) tx.remove(pointer);
}

export const spriteSetFrameMetadata = defineCommand<{
  id: string;
  frames?: number[];
  pivot?: [number, number] | null;
  bounds?: [number, number, number, number] | null;
  clip?: string | null;
}>({
  name: 'sprite.setFrameMetadata',
  title: 'Set the pivot, the solid part and the movement of frames',
  description:
    "Sets the pivot (the pixel that lands on the entity's position) and the bounds (the solid part) of the listed frames, or of the whole sheet when `frames` is left out. " +
    "A frame without its own values uses the sheet's. null removes a value. A SpriteRenderer with a `pivot` of its own keeps that one. " +
    '`clip` is for tile maps: wherever a tile is painted with one of the listed frames, it shows that clip of the sheet over and over (water, torches, grass), every one in step, and is as solid as before.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID },
    {
      frames: S.arr(S.int(0, 4095), { min: 1, max: 4096, unique: true, description: 'The frames to change; left out: the values of the whole sheet.' }),
      pivot: S.oneOf(PIVOT, { type: 'null' }),
      bounds: S.oneOf(BOUNDS, { type: 'null' }),
      clip: S.oneOf(CLIP_NAME, { type: 'null' }),
    },
  ),
  result: S.obj({}),
  examples: [
    { title: 'Feet in the middle of the bottom edge, for every frame', params: { id: 'hero', pivot: [16, 32] } },
    { title: 'One frame leans forward', params: { id: 'hero', frames: [2], pivot: [14, 32] } },
    { title: 'The tile of frame 8 moves', params: { id: 'tiles', frames: [8], clip: 'water' } },
  ],
  handler: (ctx, p) => {
    const { index, sheet } = findSheet(ctx.project, p.id);
    if (p.pivot === undefined && p.bounds === undefined && p.clip === undefined) throw new CommandError('INVALID_PARAMS', 'give `pivot`, `bounds` or `clip`');
    if (p.clip !== undefined && !p.frames) throw new CommandError('INVALID_PARAMS', '`clip` is for single tiles: say which in `frames`');
    if (p.clip) findClip(sheet, p.id, p.clip);
    const at = `/assets/${index}`;
    if (!p.frames) {
      for (const key of ['pivot', 'bounds'] as const) if (p[key] !== undefined) setOrRemove(ctx, `${at}/${key}`, p[key] ?? undefined);
      ctx.describe(`set the ${what(p)} of "${p.id}"`);
      return {};
    }
    const count = frameCount(sheet);
    const beyond = p.frames.find((f) => f >= count);
    if (beyond !== undefined)
      throw new CommandError('INVALID_PARAMS', `sprite sheet "${p.id}" has ${count} frames (0 to ${count - 1}), so there is no frame ${beyond}`);
    const data = new Map((sheet.frameData ?? []).map((f) => [f.frame, { ...f }]));
    for (const frame of p.frames) {
      const f = data.get(frame) ?? { frame };
      for (const key of ['pivot', 'bounds', 'clip'] as const) {
        if (p[key] === null) delete f[key];
        else if (p[key] !== undefined) Object.assign(f, { [key]: p[key] });
      }
      if (f.pivot || f.bounds || f.clip) data.set(frame, f);
      else data.delete(frame);
    }
    const next = [...data.values()].sort((a, b) => a.frame - b.frame);
    setOrRemove(ctx, `${at}/frameData`, next.length > 0 ? (next as unknown as Json) : undefined);
    ctx.describe(`set the ${what(p)} of ${p.frames.length === 1 ? `frame ${p.frames[0]}` : `${p.frames.length} frames`} of "${p.id}"`);
    return {};
  },
});

interface FontParams {
  id: string;
  chars: string | null;
  widths?: number[];
  spacing?: number;
  lineHeight?: number;
  shadow?: number;
}

export const spriteSetFont = defineCommand<FontParams>({
  name: 'sprite.setFont',
  title: 'Say which characters a sheet shows',
  description:
    'Makes a sprite sheet of letters into a font, so that Text2D can write with it: `chars` has one character for each frame, in frame order. ' +
    'Without `widths` every character is as wide as what is drawn in its frame (an empty frame, for the space, gets a third of the widest letter), so draw the letters at the left edge of their frames. ' +
    'A character that a text needs and the font lacks is shown as a similar one (without its accent, in the other case) or as a question mark. ' +
    '`chars` null makes the sheet an ordinary one again (refused while a text is written with it). The built-in letters (asset.add with builtin:letters) are a font already.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID, chars: S.oneOf(S.str({ min: 1, max: MAX_CHARACTERS }), { type: 'null' }) },
    {
      widths: S.arr(S.int(0, 1024), { min: 1, max: MAX_CHARACTERS, description: 'The width of each character in pixels.' }),
      spacing: S.int(-64, 64, 'Pixels between two characters; default 1.'),
      lineHeight: S.int(1, 1024, 'Pixels from the top of one line to the top of the next; default: the height of the tallest frame.'),
      shadow: S.int(1, 16, 'How many pixels the shadow of a text lies to the right and below; default 1.'),
    },
  ),
  result: S.obj({}, { characters: S.int(1), widths: S.arr(S.int(0)) }),
  examples: [{ title: 'Ten digits in the first ten frames', params: { id: 'digits', chars: '0123456789' } }],
  handler: (ctx, p): JsonObject => {
    const { index, asset, sheet } = findSheet(ctx.project, p.id);
    const at = `/assets/${index}/font`;
    if (p.chars === null) {
      const options = (['widths', 'spacing', 'lineHeight', 'shadow'] as const).filter((k) => p[k] !== undefined);
      if (options.length > 0) throw new CommandError('INVALID_PARAMS', `with \`chars\` null, leave ${options.map((k) => `\`${k}\``).join(' and ')} out`);
      const [text, ...more] = writtenWith(ctx.project, p.id);
      if (text) {
        const others = more.length === 0 ? '' : ` (and ${more.length} more)`;
        throw new CommandError(
          'INVALID_STATE',
          `"${p.id}" keeps its letters while a text is written with it: ${text.who}${others}. Give that text another sheet first`,
        );
      }
      setOrRemove(ctx, at, undefined);
      ctx.describe(`make "${p.id}" an ordinary sheet`);
      return {};
    }
    const chars = [...p.chars];
    const count = frameCount(sheet);
    if (chars.length > count) throw new CommandError('INVALID_PARAMS', `\`chars\` names ${chars.length} characters, and "${p.id}" has frames for ${count}`);
    const twice = chars.find((c, i) => chars.indexOf(c) !== i);
    if (twice !== undefined) throw new CommandError('INVALID_PARAMS', `\`chars\` has "${twice}" twice, and a character is one frame`);
    if (p.widths && p.widths.length !== chars.length)
      throw new CommandError('INVALID_PARAMS', `\`widths\` has ${p.widths.length} entries for ${chars.length} characters: give one for each`);
    const widths = p.widths ?? drawnWidths(sheet, chars.length, pixelsOf(ctx, str(asset.source) ?? ''));
    const font: SheetFont = {
      chars: p.chars,
      widths,
      spacing: p.spacing ?? 1,
      ...(p.lineHeight !== undefined ? { lineHeight: p.lineHeight } : {}),
      ...(p.shadow !== undefined ? { shadow: p.shadow } : {}),
    };
    needTx(ctx).set(at, font as unknown as Json);
    ctx.describe(`make "${p.id}" a font of ${chars.length} characters`);
    return { characters: chars.length, widths: [...widths] };
  },
});

const what = (p: { pivot?: unknown; bounds?: unknown; clip?: unknown }): string =>
  [p.pivot !== undefined ? 'pivot' : '', p.bounds !== undefined ? 'bounds' : '', p.clip !== undefined ? 'clip' : ''].filter(Boolean).join(' and ');

interface ClipParams {
  id: string;
  name: string;
  frames?: number[];
  fps?: number;
  loop?: boolean | 'pingpong';
  next?: string | null;
  events?: { frame: number; name: string }[];
}

/** The clip as the project stores it: what is the default is left out. */
function clipJson(c: { frames: readonly number[]; fps: number; loop?: boolean | 'pingpong'; next?: string | null; events?: ClipParams['events'] }): Json {
  return {
    frames: [...c.frames],
    fps: c.fps,
    ...(c.loop !== undefined && c.loop !== true ? { loop: c.loop } : {}),
    ...(c.next ? { next: c.next } : {}),
    ...(c.events?.length ? { events: c.events.map((e) => ({ frame: e.frame, name: e.name })) } : {}),
  };
}

export const animation2dCreate = defineCommand<ClipParams & { frames: number[] }>({
  name: 'animation2D.create',
  title: 'Make an animation clip',
  description:
    'Adds a named clip to a sprite sheet. Every entity that shows the sheet and has a SpriteAnimator can play it: name it in the animator\'s `clip` to start with it, or play it from a script (`this.entity.playSprite("walk")`). ' +
    LOOP_NOTE,
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID, name: CLIP_NAME, frames: FRAMES },
    {
      fps: { ...FPS, description: 'Frames per second; default 8.' },
      loop: LOOP,
      next: S.str({ pattern: ID_PATTERN, description: 'With `loop` false: the clip that plays after this one.' }),
      events: EVENTS,
    },
  ),
  result: S.obj({ seconds: S.num(undefined, undefined, 'How long the clip takes once through.') }),
  examples: [
    {
      title: 'A walk that sends "step" when a foot comes down',
      params: { id: 'hero', name: 'walk', frames: [0, 1, 2, 3], fps: 8, events: [{ frame: 1, name: 'step' }] },
    },
    { title: 'A blink that goes back to standing', params: { id: 'hero', name: 'blink', frames: [1, 0], fps: 10, loop: false, next: 'walk' } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    if (sheet.clips && Object.hasOwn(sheet.clips, p.name)) {
      throw new CommandError('INVALID_STATE', `sprite sheet "${p.id}" already has a clip "${p.name}": change it with animation2D.setFrames`);
    }
    const clip = clipJson({ ...p, fps: p.fps ?? 8 });
    if (sheet.clips) tx.set(`/assets/${index}/clips/${p.name}`, clip);
    else tx.set(`/assets/${index}/clips`, { [p.name]: clip });
    ctx.describe(`make clip "${p.name}" of "${p.id}"`);
    return { seconds: round(clipSeconds(clip as unknown as SheetClip)) };
  },
});

export const animation2dSetFrames = defineCommand<ClipParams>({
  name: 'animation2D.setFrames',
  title: 'Change an animation clip',
  description: `Changes the frames, the speed, how the clip repeats, what follows it, or its events; what is left out stays. An empty \`events\` list removes them and null removes \`next\`. ${LOOP_NOTE}`,
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID, name: CLIP_NAME },
    { frames: FRAMES, fps: FPS, loop: LOOP, next: S.oneOf(S.str({ pattern: ID_PATTERN }), { type: 'null' }), events: EVENTS },
  ),
  result: S.obj({ seconds: S.num() }),
  examples: [{ title: 'Faster', params: { id: 'hero', name: 'walk', fps: 12 } }],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    const old = findClip(sheet, p.id, p.name);
    if ([p.frames, p.fps, p.loop, p.next, p.events].every((v) => v === undefined))
      throw new CommandError('INVALID_PARAMS', 'give at least one of `frames`, `fps`, `loop`, `next` and `events`');
    const loop = p.loop ?? old.loop;
    const clip = clipJson({
      frames: p.frames ?? old.frames,
      fps: p.fps ?? old.fps,
      ...(loop !== undefined ? { loop } : {}),
      // A clip that no longer plays once has nothing to go on with.
      next: p.next !== undefined ? p.next : p.loop !== undefined && p.loop !== false ? null : (old.next ?? null),
      events: p.events ?? (old.events as ClipParams['events']) ?? [],
    });
    tx.set(`/assets/${index}/clips/${p.name}`, clip);
    ctx.describe(`change clip "${p.name}" of "${p.id}"`);
    return { seconds: round(clipSeconds(clip as unknown as SheetClip)) };
  },
});

export const animation2dRename = defineCommand<{ id: string; name: string; to: string }>({
  name: 'animation2D.rename',
  title: 'Rename an animation clip',
  description:
    'Gives a clip another name and changes everything in the project that names it: the animators that start with it, the clips that go on with it, the tiles that move with it, the dialogues that use it as a face or a background, the cinematics that play it, and the settings of scripts on entities that show the sheet. Scripts are not changed; the result lists those that may name it.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, name: CLIP_NAME, to: CLIP_NAME }),
  result: S.obj({
    updated: S.int(0, undefined, 'How many animators, clips, settings and lines of dialogues were changed with it.'),
    settings: settingsSchema('. They were changed too.'),
    scripts: S.arr(S.str(), { description: SCRIPTS_NOTE }),
  }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    findClip(sheet, p.id, p.name);
    if (p.to === p.name) return { updated: 0, settings: [], scripts: [] };
    if (sheet.clips && Object.hasOwn(sheet.clips, p.to)) throw new CommandError('INVALID_STATE', `sprite sheet "${p.id}" already has a clip "${p.to}"`);
    const settings = settingUses(ctx.project, p.id, p.name);
    const uses = [
      ...animatorUses(ctx.project, p.id, p.name).map((u) => `${u.pointer}/${u.member}`),
      ...settings.map((u) => u.pointer),
      ...[...clipUses(ctx.project, p.id, p.name)].map((u) => u.pointer),
    ];
    let updated = uses.length;
    // The whole list is written, so the clip keeps its place in it.
    const clips = Object.entries(sheet.clips ?? {}).map(([name, c]) => {
      const goesOn = c.next === p.name;
      if (goesOn) updated++;
      return [name === p.name ? p.to : name, goesOn ? { ...c, next: p.to } : c] as const;
    });
    tx.set(`/assets/${index}/clips`, Object.fromEntries(clips) as unknown as Json);
    const tiles = (sheet.frameData ?? []).filter((f) => f.clip === p.name).length;
    if (tiles > 0) tx.set(`/assets/${index}/frameData`, (sheet.frameData ?? []).map((f) => (f.clip === p.name ? { ...f, clip: p.to } : f)) as unknown as Json);
    updated += tiles;
    for (const at of uses) tx.set(at, p.to);
    ctx.describe(`rename clip "${p.name}" of "${p.id}" to "${p.to}"`);
    return { updated, settings: settingsView(settings), scripts: scriptsNaming(ctx, p.name) };
  },
});

export const animation2dDelete = defineCommand<{ id: string; name: string }>({
  name: 'animation2D.delete',
  title: 'Delete an animation clip',
  description:
    'Removes a clip from a sprite sheet. Refused (and nothing changes) while an animator starts with it, another clip goes on with it, a tile moves with it, a dialogue uses it as a face or a background, or a cinematic plays it: the message names where. A script whose settings name it finds nothing to play afterwards; the result lists them.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, name: CLIP_NAME }),
  result: S.obj({ settings: settingsSchema(', which is gone. Give them another one.'), scripts: S.arr(S.str(), { description: SCRIPTS_NOTE }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    findClip(sheet, p.id, p.name);
    const users = [
      ...Object.entries(sheet.clips ?? {}).flatMap(([name, c]) => (name !== p.name && c.next === p.name ? [`clip "${name}"`] : [])),
      ...(sheet.frameData ?? []).flatMap((f) => (f.clip === p.name ? [`the tile of frame ${f.frame}`] : [])),
      ...animatorUses(ctx.project, p.id, p.name).map((u) => u.who),
      ...new Set([...clipUses(ctx.project, p.id, p.name)].map((u) => u.who)),
    ];
    if (users.length > 0) {
      const more = users.length > 5 ? ` and ${users.length - 5} more` : '';
      throw new CommandError(
        'INVALID_STATE',
        `clip "${p.name}" is used by ${users.slice(0, 5).join(', ')}${more}: give ${users.length === 1 ? 'it' : 'them'} another clip first`,
      );
    }
    const settings = settingUses(ctx.project, p.id, p.name);
    if (Object.keys(sheet.clips ?? {}).length === 1) tx.remove(`/assets/${index}/clips`);
    else tx.remove(`/assets/${index}/clips/${p.name}`);
    ctx.describe(`delete clip "${p.name}" of "${p.id}"`);
    return { settings: settingsView(settings), scripts: scriptsNaming(ctx, p.name) };
  },
});

export const animation2dPreview = defineCommand<{ id: string; name: string }>({
  name: 'animation2D.preview',
  title: 'See when a clip shows what',
  description:
    'The frames of a clip in the order they are shown, with the time each one appears and its place in the picture, and the events with their times: once through, there and back for "pingpong". The game plays the same (runtime.screenshot shows it as a picture).',
  scope: 'read',
  params: S.obj({ id: ASSET_ID, name: CLIP_NAME }),
  result: S.obj(
    {
      seconds: S.num(undefined, undefined, 'How long it takes once through.'),
      loop: S.any('true, false or "pingpong".'),
      shown: S.arr(S.obj({ at: S.num(undefined, undefined, 'Seconds from the start.'), frame: S.int(0), rect: S.tuple(4, S.int(0)) })),
      events: S.arr(S.obj({ at: S.num(), name: S.str() })),
    },
    { next: S.str() },
  ),
  handler: (ctx, p) => {
    const { sheet } = findSheet(ctx.project, p.id);
    const clip = findClip(sheet, p.id, p.name);
    const laid = layoutClip(clip);
    return {
      seconds: round(clipSeconds(clip)),
      loop: clip.loop ?? true,
      shown: laid.frames.map((frame, i) => ({ at: round(i / clip.fps), frame, rect: [...frameRect(sheet, frame)] })),
      events: laid.events.map((e) => ({ at: round(e.index / clip.fps), name: e.name })),
      ...(clip.next !== undefined ? { next: clip.next } : {}),
    };
  },
});

export const spriteCommands = [
  spriteGet,
  spriteImport,
  spriteDraw,
  spriteSlice,
  spriteSetFrameMetadata,
  spriteSetFont,
  animation2dCreate,
  animation2dSetFrames,
  animation2dRename,
  animation2dDelete,
  animation2dPreview,
];
