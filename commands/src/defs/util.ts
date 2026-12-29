/** Helpers the command definitions share. */

import { BUILTIN_SOURCES, type ImageData8, PngError } from '@retro32/runtime';
import type { Transaction } from '../document.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { textFiles } from '../files.ts';
import { isRObject, type Json, type RJson, type RObject } from '../json.ts';
import { isPictureFile, pictureOf, pictureSizeOf } from '../pictures.ts';
import type { Context } from '../types.ts';

/** The component names a project may use (the tools tests check this list against the project schema). */
export const COMPONENT_NAMES = [
  'Transform2D',
  'Transform3D',
  'Tags',
  'SpriteRenderer',
  'SpriteAnimator',
  'Tilemap2D',
  'Parallax2D',
  'Text2D',
  'DialoguePlayer',
  'Camera2D',
  'Collider2D',
  'CharacterController2D',
  'MeshRenderer',
  'Camera3D',
  'Light',
  'ParticleEmitter',
  'Trail',
  'Body3D',
  'Collider3D',
  'CharacterController3D',
  'AnimationPlayer',
  'Bone',
  'SoundSource',
  'Script',
] as const;

/** The component fields that name an asset, and the kind each needs (the tools tests check the list against the project schema). */
export const ASSET_FIELDS = [
  { component: 'SpriteRenderer', field: 'atlas', kind: 'atlas' },
  { component: 'Tilemap2D', field: 'atlas', kind: 'atlas' },
  { component: 'Text2D', field: 'atlas', kind: 'atlas' },
  { component: 'ParticleEmitter', field: 'atlas', kind: 'atlas' },
  { component: 'MeshRenderer', field: 'mesh', kind: 'mesh' },
  { component: 'AnimationPlayer', field: 'model', kind: 'mesh' },
  { component: 'MeshRenderer', field: 'texture', kind: 'texture' },
  { component: 'MeshRenderer', field: 'glow', kind: 'texture' },
  { component: 'Script', field: 'script', kind: 'script' },
  { component: 'SoundSource', field: 'sound', kind: 'sound' },
] as const;

/** The textures that have another one laid over them (`detail`): which they are, and where they name it. */
export function* detailUses(project: RObject, texture: string): Generator<{ who: string; pointer: string }> {
  for (const [i, a] of list(project.assets).entries()) {
    const asset = obj(a);
    if (obj(asset?.detail)?.texture === texture) yield { who: str(asset?.id) ?? '', pointer: `/assets/${i}/detail/texture` };
  }
}

export const ID_PATTERN = '^[a-z0-9][a-z0-9_-]{0,63}$';

export const SCENE_ID = S.str({
  pattern: ID_PATTERN,
  description: 'A scene id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit.',
});
export const ASSET_ID = S.str({
  pattern: ID_PATTERN,
  description: 'An asset id: lower-case letters, digits, "-" and "_", at most 64 characters, starting with a letter or digit.',
});
export const ENTITY_ID = S.int(1, 4294967295, 'An entity id (unique within its scene; not given out again while the project stays loaded).');
export const NAME = S.str({ min: 1, max: 128, description: 'A name of 1 to 128 characters.' });
export const COMPONENT = S.enums(COMPONENT_NAMES, 'A component name.');

/** How clips repeat, of sprite sheets as of characters. */
export const LOOP = S.oneOf({ type: 'boolean' }, { const: 'pingpong' });
export const LOOP_NOTE = 'true starts again at the end, false plays once, "pingpong" plays there and back.';
export const CLIP_NAME = S.str({ pattern: ID_PATTERN, description: 'A clip name: lower-case letters, digits, "-" and "_".' });
export const SCRIPTS_NOTE = 'Script files that have the name in quotes and may play the clip; they are not changed.';

export const list = (v: RJson | undefined): readonly RJson[] => (Array.isArray(v) ? (v as readonly RJson[]) : []);
export const obj = (v: RJson | undefined): RObject | undefined => (isRObject(v) ? v : undefined);
export const str = (v: RJson | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

export function needTx(ctx: Context): Transaction {
  if (!ctx.tx) throw new CommandError('INTERNAL', 'this command needs a transaction');
  return ctx.tx;
}

const some = (names: readonly string[], max = 20): string =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;

export function findScene(project: RObject, id: string): { index: number; scene: RObject } {
  const scenes = list(project.scenes);
  const index = scenes.findIndex((s) => isRObject(s) && s.id === id);
  const scene = obj(scenes[index]);
  if (index < 0 || !scene) {
    const ids = scenes.map((s) => str(obj(s)?.id) ?? '?');
    throw new CommandError('NOT_FOUND', `there is no scene "${id}"; the scenes are: ${some(ids) || 'none'}`, { scenes: ids.slice(0, 50) });
  }
  return { index, scene };
}

export function findEntity(scene: RObject, id: number): { index: number; entity: RObject } {
  const entities = list(scene.entities);
  const index = entities.findIndex((e) => isRObject(e) && e.id === id);
  const entity = obj(entities[index]);
  if (index < 0 || !entity) throw new CommandError('NOT_FOUND', `scene "${String(scene.id)}" has no entity ${id} (entity.list shows them)`);
  return { index, entity };
}

export function findAsset(project: RObject, id: string): { index: number; asset: RObject } {
  const assets = list(project.assets);
  const index = assets.findIndex((a) => isRObject(a) && a.id === id);
  const asset = obj(assets[index]);
  if (index < 0 || !asset) {
    const ids = assets.map((a) => str(obj(a)?.id) ?? '?');
    throw new CommandError('NOT_FOUND', `there is no asset "${id}"; the assets are: ${some(ids) || 'none'}`, { assets: ids.slice(0, 50) });
  }
  return { index, asset };
}

/** The pixels behind an asset's source: a picture file of the project, or a built-in one. A source that is neither is a CommandError that says what is wrong. */
export function pixelsOf(ctx: Context, source: string): ImageData8 {
  if (isPictureFile(source)) {
    try {
      return pictureOf(ctx.files, source);
    } catch (e) {
      if (e instanceof PngError) throw new CommandError(ctx.files.has(source) ? 'INVALID_PARAMS' : 'NOT_FOUND', `${source}: ${e.message}`);
      throw e;
    }
  }
  const builtin = BUILTIN_SOURCES.get(source);
  if (builtin?.type !== 'image') throw new CommandError('INVALID_PARAMS', `"${source}" is not a picture`);
  return builtin.create();
}

/** The size of the picture behind a source, for the picture files of the project and the sources the host can measure. */
export function pictureSize(ctx: Context, source: string): { width: number; height: number } | undefined {
  if (isPictureFile(source)) return pictureSizeOf(ctx.files, source);
  const info = ctx.services.builtins?.find((b) => b.source === source);
  return info?.type === 'image' && info.width !== undefined && info.height !== undefined ? { width: info.width, height: info.height } : undefined;
}

/** A script that a command brings with a character: the one that an earlier character brought, as it is now, or a new one with this text. */
export function broughtScript(ctx: Context, wanted: string, text: string): { id: string; path: string } {
  for (let n = 1; ; n++) {
    const id = n === 1 ? wanted : `${wanted}-${n}`;
    const path = `scripts/${id}.ts`;
    const there = list(ctx.project.assets)
      .map(obj)
      .find((a) => a?.id === id);
    if (there?.kind === 'script' && there.source === path && ctx.files.has(path)) return { id, path };
    if (there || ctx.files.has(path)) continue;
    needTx(ctx).writeFile(path, text);
    appendTo(needTx(ctx), 'assets', { id, kind: 'script', source: path });
    return { id, path };
  }
}

export function entityPointer(sceneIndex: number, entityIndex: number): string {
  return `/scenes/${sceneIndex}/entities/${entityIndex}`;
}

/** Which entities of a list have a component, by its name. Remembered for lists that no longer change. */
const holders = new WeakMap<object, Map<string, readonly number[]>>();

function holding(entities: readonly RJson[], component: string): readonly number[] {
  const known = holders.get(entities) ?? new Map<string, readonly number[]>();
  const found = known.get(component) ?? entities.flatMap((e, i) => (obj(obj(e)?.components)?.[component] === undefined ? [] : [i]));
  if (Object.isFrozen(entities)) holders.set(entities, known.set(component, found));
  return found;
}

/**
 * The components of every entity of every scene and of every prefab, with where they are and what to call their owner in a message. With the
 * name of a component only those that have it, which costs next to nothing in a large project.
 */
export function* everyComponents(
  project: RObject,
  having?: string,
): Generator<{ components: RObject; pointer: string; who: string; scene?: string; entity?: number; prefab?: string }> {
  for (const [si, s] of list(project.scenes).entries()) {
    const scene = str(obj(s)?.id) ?? '';
    const entities = list(obj(s)?.entities);
    for (const ei of having === undefined ? entities.keys() : holding(entities, having)) {
      const entity = obj(entities[ei]);
      const components = obj(entity?.components);
      if (!entity || !components) continue;
      const id = Number(entity.id);
      yield {
        components,
        pointer: `${entityPointer(si, ei)}/components`,
        who: `entity ${id} "${str(entity.name) ?? ''}" of scene "${scene}"`,
        scene,
        entity: id,
      };
    }
  }
  for (const [pi, p] of list(project.prefabs).entries()) {
    const prefab = obj(p);
    const components = obj(prefab?.components);
    const id = str(prefab?.id) ?? '';
    if (components && (having === undefined || components[having] !== undefined))
      yield { components, pointer: `/prefabs/${pi}/components`, who: `prefab "${id}"`, prefab: id };
  }
}

/** Whether a script has a name in quotes: it may play the clip or the passage of that name, which only its author can tell. */
export const isInQuotes = (text: string, name: string): boolean => [`'${name}'`, `"${name}"`, `\`${name}\``].some((q) => text.includes(q));

/** The script files that have a name in quotes. */
export const scriptsNaming = (ctx: Context, name: string): string[] =>
  [...textFiles(ctx.files)].flatMap(([path, text]) => (path.startsWith('scripts/') && isInQuotes(text, name) ? [path] : [])).sort();

/** A game of one kind never draws what belongs to the other kind. It is better to say so than to add something that nobody will see. */
export function mustDraw(ctx: Context, space: '2d' | '3d', what: string): void {
  const kind = str(ctx.project.kind);
  if (kind === space || kind === 'hybrid') return;
  throw new CommandError(
    'INVALID_STATE',
    `this is a ${space === '2d' ? '3D' : '2D'} game, and ${what}: make it a 2D + 3D game first (project.update with the kind "hybrid" and settings.render${space})`,
  );
}

/** The settings of the script on somebody that are just this name. The scripts that heroes get are told in their settings which clips to play. */
export function settingsNaming(project: RObject, owner: { components: RObject; pointer: string; who: string }, name: string) {
  const script = obj(owner.components.Script);
  const file = str(obj(list(project.assets).find((a) => obj(a)?.id === script?.script))?.source);
  return Object.entries(obj(script?.props) ?? {}).flatMap(([setting, value]) =>
    value === name ? [{ who: owner.who, setting, ...(file === undefined ? {} : { script: file }), pointer: `${owner.pointer}/Script/props/${setting}` }] : [],
  );
}
/** The same for the result of a command, with what the command did about them. */
export const settingsSchema = (what: string) =>
  S.arr(S.obj({ who: S.str(), setting: S.str() }, { script: S.str() }), {
    description: `Settings of scripts, on whoever shows the clip, that are the name of the clip${what}`,
  });
export const settingsView = (found: ReturnType<typeof settingsNaming>): { who: string; setting: string; script?: string }[] =>
  found.map(({ pointer: _, ...rest }) => rest);

/** The short description of an entity that listings use. */
export function entitySummary(e: RObject): { [key: string]: Json } {
  const components = obj(e.components) ?? {};
  const tags = components.Tags;
  return {
    id: e.id as number,
    name: e.name as string,
    ...(typeof e.parent === 'number' ? { parent: e.parent } : {}),
    ...(Array.isArray(tags) && tags.length > 0 ? { tags: [...tags] as string[] } : {}),
    components: Object.keys(components),
  };
}

/**
 * Applies a merge patch to the project through the transaction: objects are merged key by key, `null` removes a key,
 * anything else (numbers, strings, arrays) replaces. Each leaf becomes one operation, so the undo step stays small.
 */
export function mergePatch(tx: Transaction, pointer: string, current: RJson | undefined, patch: Json): void {
  if (patch !== null && typeof patch === 'object' && !Array.isArray(patch) && isRObject(current)) {
    for (const [key, value] of Object.entries(patch)) {
      const child = `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      if (value === null) {
        if (Object.hasOwn(current, key)) tx.remove(child);
      } else mergePatch(tx, child, current[key], value);
    }
    return;
  }
  tx.set(pointer, patch);
}

/** Entities that have `id` as an ancestor (children, grandchildren, …), not including `id`. */
export function descendants(scene: RObject, id: number): number[] {
  // One pass to find every entity's children, then a walk that touches each entity once: a scene may be one chain of 10,000 entities.
  const children = new Map<number, number[]>();
  for (const e of list(scene.entities).filter(isRObject)) {
    if (typeof e.id !== 'number' || typeof e.parent !== 'number') continue;
    const siblings = children.get(e.parent);
    if (siblings) siblings.push(e.id);
    else children.set(e.parent, [e.id]);
  }
  const out: number[] = [];
  const seen = new Set<number>([id]);
  const queue = [id];
  for (let at = 0; at < queue.length; at++) {
    for (const kid of children.get(queue[at] as number) ?? []) {
      if (seen.has(kid)) continue;
      seen.add(kid);
      out.push(kid);
      queue.push(kid);
    }
  }
  return out;
}

/** Appends to a top-level list of the project (`assets`, `prefabs`), creating the list if the project has none yet. Returns the index. */
export function appendTo(tx: Transaction, key: 'assets' | 'prefabs' | 'variables' | 'cinematics', value: Json): number {
  if (!Array.isArray(tx.project[key])) tx.set(`/${key}`, []);
  return tx.insert(`/${key}/-`, value);
}
