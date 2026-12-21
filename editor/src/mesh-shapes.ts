/**
 * The triangles of the meshes a project uses, as the 3D viewport needs them to pick: the same built-in meshes the renderer is given
 * (`bindAssets` makes them from the same sources), so what is clicked is what is drawn.
 */
import type { RObject } from '@retro32/commands';
import { MESH_VERTEX_STRIDE } from '@retro32/renderer/resources';
import { BUILTIN_SOURCES } from '@retro32/runtime';
import type { MeshLookup, MeshShape } from './geometry3d.ts';
import { assetsOf } from './project-view.ts';

const FLOATS = MESH_VERTEX_STRIDE / 4;

/** The vertex positions, the triangles and the box of an interleaved mesh (position, normal, uv and colour per vertex). */
export function meshShapeOf(data: { vertices: Float32Array; indices: ArrayLike<number> }): MeshShape {
  const count = Math.floor(data.vertices.length / FLOATS);
  const positions = new Float32Array(count * 3);
  let lo: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  let hi: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const v = data.vertices[i * FLOATS + k] as number;
      positions[i * 3 + k] = v;
      lo[k] = Math.min(lo[k] as number, v);
      hi[k] = Math.max(hi[k] as number, v);
    }
  }
  if (count === 0) {
    lo = [0, 0, 0];
    hi = [0, 0, 0];
  }
  return { positions, indices: data.indices, min: lo, max: hi };
}

const made = new Map<string, MeshShape | null>();

/** The shape of a built-in mesh by its source (`builtin:cube`), or undefined for a source that is not a mesh. Made once. */
export function builtinMeshShape(source: string): MeshShape | undefined {
  const known = made.get(source);
  if (known !== undefined) return known ?? undefined;
  const b = BUILTIN_SOURCES.get(source);
  const shape = b?.type === 'mesh' ? meshShapeOf(b.create()) : undefined;
  made.set(source, shape ?? null);
  return shape;
}

/** The meshes of a project by asset id. An asset that is not a mesh, or whose source this build does not know, has no shape. */
export function meshLookup(project: RObject): MeshLookup {
  const sources = new Map(assetsOf(project, 'mesh').map((a) => [a.id, a.source]));
  return (id) => {
    const source = sources.get(id);
    return source === undefined ? undefined : builtinMeshShape(source);
  };
}
