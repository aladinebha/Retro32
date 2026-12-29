/** The committed project as the interface reads it: plain shapes and the few lookups the panels need. The project itself is only ever changed by commands. */
import { type RObject, sharedOf } from '@retro32/commands';
import type { Shape, Sheet, SheetClip } from '@retro32/runtime';

export interface EntityView {
  id: number;
  name: string;
  parent?: number;
  components: { [name: string]: unknown };
}

export interface SceneView {
  id: string;
  name: string;
  entities: EntityView[];
  environment?: { [key: string]: unknown };
  sound?: { [key: string]: unknown };
  look?: { [key: string]: unknown };
  fade?: { [key: string]: unknown };
}

export type AssetKind = 'atlas' | 'texture' | 'mesh' | 'sound' | 'script';

/** An asset; a sprite sheet (`atlas`) says how its picture is cut, and which clips it has. */
export interface AssetView extends Sheet {
  id: string;
  kind: AssetKind;
  source: string;
  repeat?: boolean;
  /** Of a texture: the fine one that is laid over it, how many metres it covers and how much of it is seen. */
  detail?: { texture: string; size: number; strength?: number };
  shape?: Shape;
  /** Of a mesh that bends: the names of its bones. */
  joints?: string[];
  /** Where a model or a texture that was brought in came from. */
  imported?: { file: string; size?: number; turn?: boolean; travel?: boolean; hash?: string };
}

export const scenesOf = (project: RObject): readonly SceneView[] => (project.scenes ?? []) as unknown as SceneView[];
export const sceneOf = (project: RObject, id: string): SceneView | undefined => scenesOf(project).find((s) => s.id === id);
export const assetsOf = (project: RObject, kind?: AssetKind): readonly AssetView[] =>
  ((project.assets ?? []) as unknown as AssetView[]).filter((a) => kind === undefined || a.kind === kind);
/** A template that scripts spawn and that can be put into a scene: one entity without a place in the tree. */
export interface PrefabView {
  id: string;
  name: string;
  components: { [name: string]: unknown };
}
export const prefabsOf = (project: RObject): readonly PrefabView[] => (project.prefabs ?? []) as unknown as PrefabView[];
export const entityOf = (scene: SceneView | undefined, id: number | undefined): EntityView | undefined =>
  id === undefined ? undefined : scene?.entities.find((e) => e.id === id);

/** `wish`, or the first of `wish 2`, `wish 3`... that is not taken. */
export function freeName(taken: ReadonlySet<string>, wish: string, join: string): string {
  let name = wish;
  for (let n = 2; taken.has(name); n++) name = `${wish}${join}${n}`;
  return name;
}

export const hasTransform2D = (e: EntityView): boolean => e.components.Transform2D !== undefined;
export const hasTransform3D = (e: EntityView): boolean => e.components.Transform3D !== undefined;

/**
 * The frame an entity shows when the game starts: the first one of the clip its animator starts with (its own, or its sheet's), else the one its sprite says.
 */
export function shownFrame(sheet: Sheet | undefined, components: { [name: string]: unknown }): number {
  const sprite = components.SpriteRenderer as { frame?: number } | undefined;
  const animator = components.SpriteAnimator as { clip?: string; playing?: boolean; clips?: { [name: string]: SheetClip } } | undefined;
  const name = animator?.playing === false ? undefined : animator?.clip;
  const clip = name === undefined ? undefined : (animator?.clips?.[name] ?? sheet?.clips?.[name]);
  return clip?.frames[0] ?? sprite?.frame ?? 0;
}

/** The sprite sheet an entity shows, when it shows one the project has. */
export function sheetOf(project: RObject, entity: EntityView): AssetView | undefined {
  const id = (entity.components.SpriteRenderer as { atlas?: unknown } | undefined)?.atlas;
  return typeof id === 'string' ? assetsOf(project, 'atlas').find((a) => a.id === id) : undefined;
}

/** The clips a component can start with: the entity's own first, then those of its sprite sheet or of its model, each name once. */
export function clipNames(project: RObject, entity: EntityView | undefined, of: 'SpriteAnimator' | 'AnimationPlayer'): string[] {
  if (!entity) return [];
  const own = Object.keys((entity.components[of] as { clips?: object } | undefined)?.clips ?? {});
  const shared = Object.keys((of === 'SpriteAnimator' ? sheetOf(project, entity)?.clips : sharedOf(project, entity.components as RObject)?.moves) ?? {});
  return [...new Set([...own, ...shared])];
}

/** A row of the tree: a thing, how deep it is, and that it is number `at` of the `of` things beside it. */
export interface TreeRow<E> {
  entity: E;
  depth: number;
  hasChildren: boolean;
  at: number;
  of: number;
}

/**
 * Parents before their children, each child right after its parent, in the order the project lists them. An entity whose parent is missing is shown
 * as a root. It works with a stack of its own and never calls itself: a scene may be one chain of as many entities as a scene holds (10,000), and a
 * call for each level would run out of stack long before that.
 */
export function orderForTree<E extends { id: number; parent?: number }>(entities: readonly E[], collapsed: ReadonlySet<number> = new Set()): TreeRow<E>[] {
  const ids = new Set<number>();
  for (const e of entities) ids.add(e.id);
  const byParent = new Map<number | undefined, E[]>();
  for (const e of entities) {
    const key = e.parent !== undefined && ids.has(e.parent) ? e.parent : undefined;
    const siblings = byParent.get(key);
    if (siblings) siblings.push(e);
    else byParent.set(key, [e]);
  }
  const out: TreeRow<E>[] = [];
  const seen = new Set<number>();
  const stack: { list: readonly E[]; next: number; depth: number }[] = [{ list: byParent.get(undefined) ?? [], next: 0, depth: 0 }];
  for (let top = stack.at(-1); top; top = stack.at(-1)) {
    const e = top.list[top.next++];
    if (e === undefined) {
      stack.pop();
      continue;
    }
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const kids = byParent.get(e.id) ?? [];
    out.push({ entity: e, depth: top.depth, hasChildren: kids.length > 0, at: top.next, of: top.list.length });
    if (kids.length > 0 && !collapsed.has(e.id)) stack.push({ list: kids, next: 0, depth: top.depth + 1 });
  }
  return out;
}

/** Those of the ids that are not below another one of them: what happens to them happens to the rest too. */
export function topOf(scene: SceneView, ids: readonly number[]): number[] {
  const chosen = new Set(ids);
  const parentOf = new Map(scene.entities.map((e) => [e.id, e.parent]));
  return ids.filter((id) => {
    const seen = new Set<number>([id]);
    for (let up = parentOf.get(id); up !== undefined && !seen.has(up); up = parentOf.get(up)) {
      if (chosen.has(up)) return false;
      seen.add(up);
    }
    return parentOf.has(id);
  });
}

/** `id` and everything below it. */
export function subtreeIds(scene: SceneView, id: number): number[] {
  const children = new Map<number, number[]>();
  for (const e of scene.entities) {
    if (e.parent === undefined) continue;
    const siblings = children.get(e.parent);
    if (siblings) siblings.push(e.id);
    else children.set(e.parent, [e.id]);
  }
  const out = [id];
  const seen = new Set<number>(out);
  for (let i = 0; i < out.length; i++) {
    for (const kid of children.get(out[i] as number) ?? []) {
      if (seen.has(kid)) continue;
      seen.add(kid);
      out.push(kid);
    }
  }
  return out;
}

/** The first line of an error from the command layer, without its codes, for a toast. */
/** Names for a sentence: at most three of them, and how many more there are. */
export const nameList = (names: readonly string[]): string =>
  names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');

export const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
