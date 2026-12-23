/**
 * Sprite sheets and their animation clips: how a picture is cut into frames, where the pivot and the solid part of a frame are, and which clips play
 * them. All of it belongs to the atlas asset, so every entity that shows the sheet can use it.
 */
import { clipSeconds, cutPicture, cutProblem, frameBounds, frameCount, frameRect, layoutClip, type Rect4, type Sheet, type SheetClip } from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import type { Context } from '../types.ts';
import { ASSET_ID, everyComponents, findAsset, ID_PATTERN, needTx, obj, pictureSize, str } from './util.ts';

const PIXELS = S.int(0, 4095);
const RECT = S.tuple(4, PIXELS, '[x, y, width, height] in the pixels of the picture.');
const FRAMES = S.arr(S.int(0, 4095), {
  min: 1,
  max: 256,
  description: 'Frame numbers of the sheet, in the order they are shown; a number may come more than once.',
});
const FPS = S.num(0.01, 120, 'Frames per second.');
const LOOP = S.oneOf({ type: 'boolean' }, { const: 'pingpong' });
const LOOP_NOTE = 'true starts again at the end, false plays once, "pingpong" plays there and back.';
const EVENTS = S.arr(S.obj({ frame: S.int(0, 255, 'Position in `frames`, from 0.'), name: S.str({ pattern: ID_PATTERN }) }), {
  max: 32,
  description: 'Names sent to scripts (`onAnimationEvent`) when the clip reaches a frame.',
});
const CLIP_NAME = S.str({ pattern: ID_PATTERN, description: 'A clip name: lower-case letters, digits, "-" and "_".' });
const PIVOT = S.tuple(2, S.num(-4096, 4096), "[x, y]: the pixel of the frame that lands on the entity's position.");
const BOUNDS = S.tuple(4, S.num(-4096, 4096), '[x, y, width, height] inside the frame: its solid part.');
const CLIP_VIEW = S.obj(
  { name: S.str(), frames: S.arr(S.int(0)), fps: S.num(), loop: S.any('true, false or "pingpong".'), seconds: S.num() },
  { next: S.str(), events: S.arr(S.obj({ frame: S.int(0), name: S.str() })) },
);

/** The most frames `sprite.get` lists in one call. */
const PAGE = 256;

function findSheet(project: RObject, id: string): { index: number; asset: RObject; sheet: Sheet } {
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
  sprite: RObject;
  animator: RObject | undefined;
}

/** The entities and prefabs that show a sheet, with what their sprite and their animator say. */
function showing(project: RObject, id: string): Shows[] {
  const out: Shows[] = [];
  for (const { components, pointer, who, scene, entity } of everyComponents(project)) {
    const sprite = obj(components.SpriteRenderer);
    if (sprite?.atlas !== id) continue;
    out.push({ who, ...(scene !== undefined && entity !== undefined ? { scene, entity } : {}), pointer, sprite, animator: obj(components.SpriteAnimator) });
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

/** The scripts that have a clip's name in quotes: they may play it, which only their author can tell. */
const scriptsNaming = (ctx: Context, name: string): string[] =>
  [...ctx.files]
    .flatMap(([path, text]) => (path.startsWith('scripts/') && [`'${name}'`, `"${name}"`, `\`${name}\``].some((q) => text.includes(q)) ? [path] : []))
    .sort();

const SCRIPTS_NOTE = 'Script files that have the name in quotes and may play the clip; they are not changed.';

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
          { pivot: S.tuple(2, S.num()), bounds: S.tuple(4, S.num()), own: S.bool('True if the frame has a pivot or bounds of its own.') },
        ),
      ),
      clips: S.arr(CLIP_VIEW),
      usedBy: S.arr(S.obj({ who: S.str() }, { scene: S.str(), entity: S.int(1), clip: S.str({ description: 'The clip it starts with.' }) }), {
        description: 'At most 100 are listed.',
      }),
    },
    {
      picture: S.obj({ width: S.int(1), height: S.int(1) }),
      columns: S.int(1),
      pivot: S.tuple(2, S.num(), 'For every frame without its own.'),
      bounds: S.tuple(4, S.num(), 'For every frame without its own.'),
    },
  ),
  examples: [{ title: 'The frames and clips of a sheet', params: { id: 'hero' } }],
  handler: (ctx, p) => {
    const { asset, sheet } = findSheet(ctx.project, p.id);
    const source = str(asset.source) ?? '';
    const picture = pictureSize(ctx, source);
    const count = frameCount(sheet);
    const from = p.from ?? 0;
    const own = new Set((sheet.frameData ?? []).filter((f) => f.pivot || f.bounds).map((f) => f.frame));
    const pivots = new Map((sheet.frameData ?? []).map((f) => [f.frame, f.pivot]));
    const frames: JsonObject[] = [];
    for (let i = from; i < Math.min(count, from + (p.limit ?? PAGE)); i++) {
      const pivot = pivots.get(i) ?? sheet.pivot;
      const bounds = frameBounds(sheet, i);
      frames.push({
        frame: i,
        rect: [...frameRect(sheet, i)],
        ...(pivot ? { pivot: [...pivot] } : {}),
        ...(bounds ? { bounds: [...bounds] } : {}),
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
      frames,
      clips: Object.entries(sheet.clips ?? {}).map(([name, c]) => clipView(name, c)),
      usedBy: showing(ctx.project, p.id)
        .slice(0, 100)
        .map((u) => ({
          who: u.who,
          ...(u.scene !== undefined ? { scene: u.scene, entity: u.entity ?? 0 } : {}),
          ...(typeof u.animator?.clip === 'string' ? { clip: u.animator.clip } : {}),
        })),
    };
  },
});

interface SliceParams {
  id: string;
  cell?: [number, number];
  origin?: [number, number];
  spacing?: [number, number];
  frames?: number;
  rects?: [number, number, number, number][];
  was?: (number | null)[];
}

/**
 * Follows frames that got other numbers (one was deleted, or moved in the order): the frame data goes with its frame, and the clips and the entities of the
 * sheet go on showing the same pictures. A frame that is gone while something shows it stops the change.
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
}

export const spriteSlice = defineCommand<SliceParams>({
  name: 'sprite.slice',
  title: 'Cut a sprite sheet into frames',
  description:
    'Cuts the picture of a sprite sheet again. Give `cell` (the size of one frame) for equal frames, as many as fit, row by row, with `origin` and `spacing` if the sheet has a border or gaps; ' +
    'or `rects` for frames of any size. Clips and the pivots of frames that still exist stay as they are; the data of frames that are gone is dropped. ' +
    'Refused if a clip or an entity uses a frame that would be gone (the message says where), or if a frame lies outside the picture.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID },
    {
      cell: S.tuple(2, S.int(1, 1024), 'Frame size [width, height] in pixels.'),
      origin: S.tuple(2, PIXELS, 'With `cell`: where the first frame starts; default [0, 0].'),
      spacing: S.tuple(2, S.int(0, 1024), 'With `cell`: empty pixels between frames [across, down]; default [0, 0].'),
      frames: S.int(1, 4096, 'With `cell`: how many frames to make, when the last row is not full.'),
      rects: S.arr(RECT, { min: 1, max: 4096, description: 'Frames cut by hand: frame i is the i-th rectangle.' }),
      was: S.arr(S.oneOf(S.int(0, 4095), { type: 'null' }), {
        min: 1,
        max: 4096,
        description:
          'With `rects`, when frames are deleted, added in between or put in another order: the number each frame had before, or null for a new one. The clips, the frame data and the entities of the sheet are changed to go on showing the same pictures.',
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
    if ((p.cell === undefined) === (p.rects === undefined))
      throw new CommandError('INVALID_PARAMS', 'give either `cell` (equal frames) or `rects` (frames cut by hand)');
    if (p.was && !p.rects) throw new CommandError('INVALID_PARAMS', '`was` goes with `rects`');
    if (p.rects && (p.origin || p.spacing || p.frames !== undefined))
      throw new CommandError('INVALID_PARAMS', '`origin`, `spacing` and `frames` go with `cell`, not with `rects`');
    const picture = pictureSize(ctx, source);
    let cut: { grid?: Sheet['grid']; rects?: readonly Rect4[]; columns?: number; rows?: number };
    if (p.cell) {
      if (!picture) throw new CommandError('NOT_SUPPORTED', `this host does not know the size of ${source}: give \`rects\`, or a grid with asset.update`);
      try {
        cut = cutPicture(picture, {
          cell: p.cell,
          ...(p.origin ? { origin: p.origin } : {}),
          ...(p.spacing ? { spacing: p.spacing } : {}),
          ...(p.frames !== undefined ? { frames: p.frames } : {}),
        });
      } catch (e) {
        throw new CommandError('INVALID_PARAMS', e instanceof Error ? e.message : String(e));
      }
    } else cut = { rects: p.rects as readonly Rect4[] };
    const next: Sheet = { ...(cut.grid ? { grid: cut.grid } : {}), ...(cut.rects ? { rects: cut.rects } : {}) };
    const problem = picture ? cutProblem(next, picture) : undefined;
    if (problem && picture) throw new CommandError('INVALID_PARAMS', `${problem}, and the picture of "${p.id}" is ${picture.width}x${picture.height}`);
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
    return {
      frameCount: count,
      cut: next.grid ? 'grid' : 'rects',
      dropped,
      ...(cut.columns !== undefined && cut.rows !== undefined ? { columns: cut.columns, rows: cut.rows } : {}),
    };
  },
});

function setOrRemove(ctx: Context, pointer: string, value: Json | undefined): void {
  const tx = needTx(ctx);
  if (value !== undefined) tx.set(pointer, value);
  else if (tx.get(pointer) !== undefined) tx.remove(pointer);
}

export const spriteSetFrameMetadata = defineCommand<{
  id: string;
  frames?: number[];
  pivot?: [number, number] | null;
  bounds?: [number, number, number, number] | null;
}>({
  name: 'sprite.setFrameMetadata',
  title: 'Set the pivot and the solid part of frames',
  description:
    "Sets the pivot (the pixel that lands on the entity's position) and the bounds (the solid part) of the listed frames, or of the whole sheet when `frames` is left out. " +
    "A frame without its own values uses the sheet's. null removes a value. A SpriteRenderer with a `pivot` of its own keeps that one.",
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { id: ASSET_ID },
    {
      frames: S.arr(S.int(0, 4095), { min: 1, max: 4096, unique: true, description: 'The frames to change; left out: the values of the whole sheet.' }),
      pivot: S.oneOf(PIVOT, { type: 'null' }),
      bounds: S.oneOf(BOUNDS, { type: 'null' }),
    },
  ),
  result: S.obj({}),
  examples: [
    { title: 'Feet in the middle of the bottom edge, for every frame', params: { id: 'hero', pivot: [16, 32] } },
    { title: 'One frame leans forward', params: { id: 'hero', frames: [2], pivot: [14, 32] } },
  ],
  handler: (ctx, p) => {
    const { index, sheet } = findSheet(ctx.project, p.id);
    if (p.pivot === undefined && p.bounds === undefined) throw new CommandError('INVALID_PARAMS', 'give `pivot`, `bounds` or both');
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
      for (const key of ['pivot', 'bounds'] as const) {
        if (p[key] === null) delete f[key];
        else if (p[key] !== undefined) Object.assign(f, { [key]: p[key] });
      }
      if (f.pivot || f.bounds) data.set(frame, f);
      else data.delete(frame);
    }
    const next = [...data.values()].sort((a, b) => a.frame - b.frame);
    setOrRemove(ctx, `${at}/frameData`, next.length > 0 ? (next as unknown as Json) : undefined);
    ctx.describe(`set the ${what(p)} of ${p.frames.length === 1 ? `frame ${p.frames[0]}` : `${p.frames.length} frames`} of "${p.id}"`);
    return {};
  },
});

const what = (p: { pivot?: unknown; bounds?: unknown }): string =>
  [p.pivot !== undefined ? 'pivot' : '', p.bounds !== undefined ? 'bounds' : ''].filter(Boolean).join(' and ');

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
    'Gives a clip another name and changes everything in the project that names it: the animators that start with it and the clips that go on with it. Scripts are not changed; the result lists those that may name it.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, name: CLIP_NAME, to: CLIP_NAME }),
  result: S.obj({ updated: S.int(0, undefined, 'How many animators and clips were changed with it.'), scripts: S.arr(S.str(), { description: SCRIPTS_NOTE }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    findClip(sheet, p.id, p.name);
    if (p.to === p.name) return { updated: 0, scripts: [] };
    if (sheet.clips && Object.hasOwn(sheet.clips, p.to)) throw new CommandError('INVALID_STATE', `sprite sheet "${p.id}" already has a clip "${p.to}"`);
    const uses = animatorUses(ctx.project, p.id, p.name);
    let updated = uses.length;
    // The whole list is written, so the clip keeps its place in it.
    const clips = Object.entries(sheet.clips ?? {}).map(([name, c]) => {
      const goesOn = c.next === p.name;
      if (goesOn) updated++;
      return [name === p.name ? p.to : name, goesOn ? { ...c, next: p.to } : c] as const;
    });
    tx.set(`/assets/${index}/clips`, Object.fromEntries(clips) as unknown as Json);
    for (const u of uses) tx.set(`${u.pointer}/${u.member}`, p.to);
    ctx.describe(`rename clip "${p.name}" of "${p.id}" to "${p.to}"`);
    return { updated, scripts: scriptsNaming(ctx, p.name) };
  },
});

export const animation2dDelete = defineCommand<{ id: string; name: string }>({
  name: 'animation2D.delete',
  title: 'Delete an animation clip',
  description:
    'Removes a clip from a sprite sheet. Refused (and nothing changes) while an animator starts with it or another clip goes on with it: the message names where.',
  scope: 'edit',
  transactional: true,
  params: S.obj({ id: ASSET_ID, name: CLIP_NAME }),
  result: S.obj({ scripts: S.arr(S.str(), { description: SCRIPTS_NOTE }) }),
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    const { index, sheet } = findSheet(ctx.project, p.id);
    findClip(sheet, p.id, p.name);
    const users = [
      ...Object.entries(sheet.clips ?? {}).flatMap(([name, c]) => (name !== p.name && c.next === p.name ? [`clip "${name}"`] : [])),
      ...animatorUses(ctx.project, p.id, p.name).map((u) => u.who),
    ];
    if (users.length > 0) {
      const more = users.length > 5 ? ` and ${users.length - 5} more` : '';
      throw new CommandError(
        'INVALID_STATE',
        `clip "${p.name}" is used by ${users.slice(0, 5).join(', ')}${more}: give ${users.length === 1 ? 'it' : 'them'} another clip first`,
      );
    }
    if (Object.keys(sheet.clips ?? {}).length === 1) tx.remove(`/assets/${index}/clips`);
    else tx.remove(`/assets/${index}/clips/${p.name}`);
    ctx.describe(`delete clip "${p.name}" of "${p.id}"`);
    return { scripts: scriptsNaming(ctx, p.name) };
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
  spriteSlice,
  spriteSetFrameMetadata,
  animation2dCreate,
  animation2dSetFrames,
  animation2dRename,
  animation2dDelete,
  animation2dPreview,
];
