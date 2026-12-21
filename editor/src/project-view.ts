/** The committed project as the interface reads it: plain shapes and the few lookups the panels need. The project itself is only ever changed by commands. */
import type { RObject } from '@retro32/commands';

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
}

export type AssetKind = 'atlas' | 'texture' | 'mesh' | 'script';

export interface AssetView {
  id: string;
  kind: AssetKind;
  source: string;
  grid?: { cell: [number, number]; origin?: [number, number]; columns: number; frames: number };
  repeat?: boolean;
}

export const scenesOf = (project: RObject): readonly SceneView[] => (project.scenes ?? []) as unknown as SceneView[];
export const sceneOf = (project: RObject, id: string): SceneView | undefined => scenesOf(project).find((s) => s.id === id);
export const assetsOf = (project: RObject, kind?: AssetKind): readonly AssetView[] =>
  ((project.assets ?? []) as unknown as AssetView[]).filter((a) => kind === undefined || a.kind === kind);
export const entityOf = (scene: SceneView | undefined, id: number | undefined): EntityView | undefined =>
  id === undefined ? undefined : scene?.entities.find((e) => e.id === id);

export const hasTransform2D = (e: EntityView): boolean => e.components.Transform2D !== undefined;
export const hasTransform3D = (e: EntityView): boolean => e.components.Transform3D !== undefined;

/**
 * Parents before their children, each child right after its parent, in the order the project lists them. An entity whose parent is missing is shown
 * as a root. It works with a stack of its own and never calls itself: a scene may be one chain of as many entities as a scene holds (10,000), and a
 * call for each level would run out of stack long before that.
 */
export function orderForTree<E extends { id: number; parent?: number }>(
  entities: readonly E[],
  collapsed: ReadonlySet<number> = new Set(),
): { entity: E; depth: number; hasChildren: boolean }[] {
  const ids = new Set<number>();
  for (const e of entities) ids.add(e.id);
  const byParent = new Map<number | undefined, E[]>();
  for (const e of entities) {
    const key = e.parent !== undefined && ids.has(e.parent) ? e.parent : undefined;
    const siblings = byParent.get(key);
    if (siblings) siblings.push(e);
    else byParent.set(key, [e]);
  }
  const out: { entity: E; depth: number; hasChildren: boolean }[] = [];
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
    out.push({ entity: e, depth: top.depth, hasChildren: kids.length > 0 });
    if (kids.length > 0 && !collapsed.has(e.id)) stack.push({ list: kids, next: 0, depth: top.depth + 1 });
  }
  return out;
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
export const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
