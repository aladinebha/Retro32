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

/** Parents before their children, each child right after its parent, in the order the project lists them. An entity whose parent is missing is shown as a root. */
export function orderForTree<E extends { id: number; parent?: number }>(
  entities: readonly E[],
  collapsed: ReadonlySet<number> = new Set(),
): { entity: E; depth: number; hasChildren: boolean }[] {
  const byParent = new Map<number | undefined, E[]>();
  const ids = new Set(entities.map((e) => e.id));
  for (const e of entities) {
    const key = e.parent !== undefined && ids.has(e.parent) ? e.parent : undefined;
    byParent.set(key, [...(byParent.get(key) ?? []), e]);
  }
  const out: { entity: E; depth: number; hasChildren: boolean }[] = [];
  const seen = new Set<number>();
  const visit = (parent: number | undefined, depth: number): void => {
    for (const e of byParent.get(parent) ?? []) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const kids = byParent.get(e.id) ?? [];
      out.push({ entity: e, depth, hasChildren: kids.length > 0 });
      if (!collapsed.has(e.id)) visit(e.id, depth + 1);
    }
  };
  visit(undefined, 0);
  return out;
}

/** `id` and everything below it. */
export function subtreeIds(scene: SceneView, id: number): number[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const e of scene.entities) if (e.parent === out[i] && !out.includes(e.id)) out.push(e.id);
  return out;
}

/** The first line of an error from the command layer, without its codes, for a toast. */
export const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
