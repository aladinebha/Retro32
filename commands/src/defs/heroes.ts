/** A 2D character that the player moves, from any sprite sheet: the 2D counterpart of `character.create` with `player`. */
import { type DefaultPivot, frameBounds, frameCount, framePivot, frameRect, type Rect4, type Sheet, type SheetClip, seenPart } from '@retro32/runtime';
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import type { Json, JsonObject, RObject } from '../json.ts';
import type { Context } from '../types.ts';
import { WALKER_2D_SCRIPT } from '../walker.ts';
import { ASSET_ID, broughtScript, CLIP_NAME, findAsset, findScene, list, mustDraw, NAME, needTx, obj, pixelsOf, SCENE_ID } from './util.ts';

const ROLES = ['idle', 'walk', 'jump', 'fall'] as const;
type Role = (typeof ROLES)[number];

/** What clips for these movements are called. A clip that is only for one side ("walk-up") is not meant, but the one for the sides ("walk-side") is. */
const CALLED: Record<Role, RegExp> = {
  idle: /^(idle|stand|standing|wait|waiting|rest|still)(-side)?$/i,
  walk: /^(walk|walking|run|running|move|go)(-side)?$/i,
  jump: /^(jump|jumping|hop|rise|up)$/i,
  fall: /^(fall|falling|drop|down)$/i,
};

/** How high the character is, in pixels, at which the speeds below are right. */
const USUAL_HEIGHT = 28;

interface HeroParams {
  scene: string;
  atlas: string;
  name?: string;
  position?: [number, number];
  view?: 'side' | 'top';
  clips?: Partial<Record<Role, string>>;
  camera?: boolean;
}

function sheetOf(project: RObject, id: string): { index: number; sheet: Sheet; source: string } {
  const { index, asset } = findAsset(project, id);
  if (asset.kind !== 'atlas') throw new CommandError('INVALID_PARAMS', `asset "${id}" is a ${String(asset.kind)}, not a sprite sheet (kind "atlas")`);
  return { index, sheet: asset as unknown as Sheet, source: String(asset.source) };
}

/** Which clip shows which movement: those that were named, and for the others the ones that are called so. */
function clipsFor(sheet: Sheet, id: string, named: Partial<Record<Role, string>>): Partial<Record<Role, string>> {
  const names = Object.keys(sheet.clips ?? {});
  const found: Partial<Record<Role, string>> = {};
  for (const role of ROLES) {
    const clip = named[role] ?? names.find((n) => n === role) ?? names.find((n) => CALLED[role].test(n));
    if (clip === undefined) continue;
    if (!names.includes(clip))
      throw new CommandError(
        'NOT_FOUND',
        `sprite sheet "${id}" has no clip "${clip}"; ${names.length > 0 ? `its clips are: ${names.join(', ')}` : 'it has no clips yet'}`,
      );
    found[role] = clip;
  }
  return found;
}

/** The clips that a sheet needs for standing and walking and does not have: from all of its frames if it has none, from the first picture of the walk otherwise. */
function missingClips(sheet: Sheet, found: Partial<Record<Role, string>>): Record<string, SheetClip> {
  const names = Object.keys(sheet.clips ?? {});
  const frames = frameCount(sheet);
  const made: Record<string, SheetClip> = {};
  if (names.length === 0 && frames > 1) made.walk = { frames: Array.from({ length: Math.min(frames, 8) }, (_, i) => i), fps: 8 };
  const walk = found.walk === undefined ? made.walk : sheet.clips?.[found.walk];
  if (found.idle === undefined && walk && !names.includes('idle')) made.idle = { frames: [walk.frames[0] ?? 0], fps: 8 };
  return made;
}

/** The part of a frame that is not empty, from its pivot: what the character collides with. */
function solidPart(ctx: Context, sheet: Sheet, source: string, frame: number): { size: [number, number]; middle: [number, number] } {
  const [x, y, w, h] = frameRect(sheet, frame);
  const pixels = pixelsOf(ctx, source);
  const fits = x + w <= pixels.width && y + h <= pixels.height;
  const box: Rect4 = frameBounds(sheet, frame) ?? (fits ? seenPart(pixels, [x, y, w, h]) : undefined) ?? [0, 0, w, h];
  const usual = (obj(obj(ctx.project.settings)?.assetDefaults)?.spritePivot ?? 'bottom-center') as DefaultPivot;
  const [px, py] = framePivot(sheet, frame, usual);
  return { size: [box[2], box[3]], middle: [box[0] + box[2] / 2 - px, box[1] + box[3] / 2 - py] };
}

/** Lets the camera of a scene follow somebody: the one that it is seen through, or what is meant to be one and has no view yet. */
function followed(ctx: Context, sceneIndex: number, scene: string, id: number, up: number): void {
  const all = list(obj(list(ctx.project.scenes)[sceneIndex])?.entities).map((e, index) => {
    const components = obj(obj(e)?.components) ?? {};
    return { index, id: Number(obj(e)?.id), camera: obj(components.Camera2D), stands: components.Transform2D !== undefined, tags: list(components.Tags) };
  });
  const first = (some: typeof all) => some.sort((a, b) => a.id - b.id)[0];
  const seen = first(all.filter((e) => e.camera)) ?? first(all.filter((e) => e.stands && e.tags.includes('camera')));
  if (!seen)
    throw new CommandError('INVALID_STATE', `scene "${scene}" has no Camera2D that could follow the character: add one first, or leave \`camera\` out`);
  const camera: JsonObject = { ...(seen.camera as JsonObject | undefined), follow: id, offset: [0, up] };
  needTx(ctx).set(`/scenes/${sceneIndex}/entities/${seen.index}/components/Camera2D`, camera);
}

const rounded = (n: number): number => Math.round(n * 100) / 100 + 0;
/** Speeds are whole steps of five: numbers that somebody would have typed. */
const speed = (n: number): number => Math.max(5, Math.round(n / 5) * 5);

export const spriteCreateHero = defineCommand<HeroParams>({
  name: 'sprite.createHero',
  title: 'Add a 2D character that the player moves',
  description:
    'Adds an entity that shows a sprite sheet and is moved by the keys, the stick or the finger: it gets a box to collide with (the part of the picture that is not empty), a CharacterController2D whose speeds suit its size, ' +
    'and a small script that plays the clip that fits and turns the picture to the side where it goes. ' +
    'Clips that are called idle, walk, jump and fall are found (also stand, run and the like); others are named in `clips`. A sheet without clips gets "walk" of its frames, and one without a clip for standing gets "idle" of the first picture of its walk. ' +
    'View "side" is for platform games: it falls, so it needs something to stand on (a tile map with solid tiles, or a Collider2D). View "top" is for games seen from above: it walks to all sides, and plays "walk-up" and "walk-down" if the sheet has them. ' +
    'For a person or an animal in 3D use character.create.',
  scope: 'edit',
  transactional: true,
  params: S.obj(
    { scene: SCENE_ID, atlas: { ...ASSET_ID, description: 'The sprite sheet (an asset of the kind "atlas").' } },
    {
      name: { ...NAME, description: 'Default "Hero".' },
      position: S.tuple(2, S.num(-1e6, 1e6), '[x, y]: where its feet are; default [0, 0].'),
      view: S.enums(['side', 'top'], 'How the game is seen; default "side".'),
      clips: S.obj({}, Object.fromEntries(ROLES.map((r) => [r, CLIP_NAME])), {
        description: 'Which clip of the sheet shows which movement, where the names do not say it.',
      }),
      camera: S.bool('Whether the camera of the scene follows it; default false.'),
    },
  ),
  result: S.obj(
    {
      id: S.int(1),
      name: S.str(),
      clips: S.free('The clip that is played for each movement: idle, walk, jump, fall. What is not there has no clip.'),
      script: S.str({ description: 'The file of the script that chooses the clips.' }),
    },
    {
      made: S.arr(S.str(), { description: 'Clips that the sheet did not have and has now.' }),
      missing: S.arr(S.enums(['idle', 'walk']), {
        description:
          'Movements that no clip of the sheet is called after, so the picture does not change with them. Name them in `clips`, or rename the clips.',
      }),
    },
  ),
  examples: [
    { title: 'The hero of a platform game', params: { scene: 'main', atlas: 'hero', position: [160, 176], camera: true } },
    { title: 'Seen from above, with clips of other names', params: { scene: 'main', atlas: 'hero', name: 'Knight', view: 'top', clips: { walk: 'walk' } } },
  ],
  handler: (ctx, p) => {
    const tx = needTx(ctx);
    mustDraw(ctx, '2d', 'a character that is made of sprites walks in 2D');
    const { index: sceneIndex } = findScene(ctx.project, p.scene);
    const { index, sheet, source } = sheetOf(ctx.project, p.atlas);
    const clips = clipsFor(sheet, p.atlas, p.clips ?? {});
    const made = missingClips(sheet, clips);
    for (const role of ['idle', 'walk'] as const) if (made[role]) clips[role] = role;
    if (Object.keys(made).length > 0) tx.set(`/assets/${index}/clips`, { ...sheet.clips, ...made } as unknown as Json);

    const first = clips.idle ?? clips.walk ?? Object.keys(sheet.clips ?? {})[0];
    const shown = first === undefined ? undefined : (made[first] ?? sheet.clips?.[first]);
    const { size, middle } = solidPart(ctx, sheet, source, shown?.frames[0] ?? 0);
    const above = p.view === 'top';
    // Seen from above, the character collides with its feet only, so that it can stand close to a wall that is behind it.
    const box: [number, number] = above ? [size[0], Math.max(1, Math.round(size[1] * 0.4))] : size;
    const feet = middle[1] + size[1] / 2;
    const [x, y] = p.position ?? [0, 0];
    const by = Math.min(4, Math.max(0.5, size[1] / USUAL_HEIGHT));

    const { id: script, path } = broughtScript(ctx, 'walker-2d', WALKER_2D_SCRIPT);
    const components: JsonObject = {
      Transform2D: { position: [x, rounded(y - feet)] },
      SpriteRenderer: { atlas: p.atlas },
      ...(first !== undefined ? { SpriteAnimator: { clip: first } } : {}),
      Collider2D: { shape: 'rect', size: box, offset: [rounded(middle[0]), rounded(feet - box[1] / 2)] },
      CharacterController2D: above
        ? { view: 'top', speed: speed(85 * by), acceleration: speed(900 * by) }
        : {
            speed: speed(110 * by),
            acceleration: speed(900 * by),
            jumpSpeed: speed(320 * by),
            gravity: speed(900 * by),
            maxFallSpeed: speed(420 * by),
            coyoteTime: 0.1,
          },
      Tags: ['player'],
      Script: { script, props: { ...clips, ...(above ? { fromAbove: true } : {}) } },
    };
    const name = p.name ?? 'Hero';
    const id = tx.allocEntityId(p.scene);
    tx.insert(`/scenes/${sceneIndex}/entities/-`, { id, name, components });
    if (p.camera) followed(ctx, sceneIndex, p.scene, id, rounded(feet - size[1] / 2));
    ctx.describe(`add the hero "${name}" to "${p.scene}"`);
    const added = Object.keys(made);
    const missing = (['idle', 'walk'] as const).filter((role) => clips[role] === undefined && Object.keys(sheet.clips ?? {}).length > 0);
    return {
      id,
      name,
      clips: { ...clips },
      script: path,
      ...(added.length > 0 ? { made: added } : {}),
      ...(missing.length > 0 ? { missing } : {}),
    };
  },
});

export const heroCommands = [spriteCreateHero];
