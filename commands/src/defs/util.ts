/** Helpers the command definitions share. */

import type { Transaction } from '../document.ts';
import { S } from '../dsl.ts';
import { CommandError } from '../errors.ts';
import { isRObject, type Json, type RJson, type RObject } from '../json.ts';
import type { Context } from '../types.ts';

/** The component names a project may use (the tools tests check this list against the project schema). */
export const COMPONENT_NAMES = [
  'Transform2D',
  'Transform3D',
  'Tags',
  'SpriteRenderer',
  'SpriteAnimator',
  'Camera2D',
  'Collider2D',
  'CharacterController2D',
  'MeshRenderer',
  'Camera3D',
  'Light',
  'Collider3D',
  'CharacterController3D',
  'AnimationPlayer',
  'Script',
] as const;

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

/** The size of the picture behind a source, for the sources the host can measure. */
export function pictureSize(ctx: Context, source: string): { width: number; height: number } | undefined {
  const info = ctx.services.builtins?.find((b) => b.source === source);
  return info?.type === 'image' && info.width !== undefined && info.height !== undefined ? { width: info.width, height: info.height } : undefined;
}

export function entityPointer(sceneIndex: number, entityIndex: number): string {
  return `/scenes/${sceneIndex}/entities/${entityIndex}`;
}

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
export function appendTo(tx: Transaction, key: 'assets' | 'prefabs', value: Json): number {
  if (!Array.isArray(tx.project[key])) tx.set(`/${key}`, []);
  return tx.insert(`/${key}/-`, value);
}
