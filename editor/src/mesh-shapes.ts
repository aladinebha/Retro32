/**
 * The triangles of the meshes a project uses: for the pictures of the asset browser, and as the 3D viewport needs them to pick. They are
 * the same meshes the renderer is given (`bindAssets` makes them with the same function), so what is clicked is what is drawn.
 */
import { type Files, isModelFile, modelOf, type RObject } from '@retro32/commands';
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import { meshOf, type Shape } from '@retro32/runtime';
import { boxAround, type MeshLookup, type MeshShape } from './geometry3d.ts';
import { assetsOf } from './project-view.ts';

const FLOATS = MESH_VERTEX_STRIDE / 4;

/** The vertex positions, the triangles and the box of an interleaved mesh (position, normal, uv and colour per vertex). */
export function meshShapeOf(data: { vertices: Float32Array; indices: ArrayLike<number> }): MeshShape {
  const count = Math.floor(data.vertices.length / FLOATS);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) positions[i * 3 + k] = data.vertices[i * FLOATS + k] as number;
  return { positions, indices: data.indices, ...boxAround(positions) };
}

interface Made {
  data: MeshData;
  shape: MeshShape;
}

/** Meshes are made once. Changing the size of a shape by hand makes many that are soon forgotten, so the oldest leave when there are too many. */
const made = new Map<string, Made | null>();
const KEEP = 256;

/** What was made of a model, for as long as somebody has it. */
const ofModels = new WeakMap<MeshData, Made>();

function madeOf(source: string, shape: Shape | undefined, files: Files | undefined): Made | null {
  if (isModelFile(source)) {
    try {
      const { mesh: data, bones } = modelOf(files ?? new Map(), source);
      let found = ofModels.get(data);
      if (!found) {
        found = { data, shape: { ...meshShapeOf(data), ...(data.skin ? { bends: { data, joints: bones } } : {}) } };
        ofModels.set(data, found);
      }
      return found;
    } catch {
      return null;
    }
  }
  const key = JSON.stringify([source, shape]);
  const known = made.get(key);
  if (known !== undefined) return known;
  let mesh: Made | null = null;
  try {
    const data = meshOf({ source, ...(shape ? { shape } : {}) });
    mesh = { data, shape: meshShapeOf(data) };
  } catch {
    // Not a mesh, or one that cannot be shaped: the problems of a project are listed elsewhere, here there is nothing to draw.
  }
  if (made.size >= KEEP) for (const old of [...made.keys()].slice(0, KEEP / 4)) made.delete(old);
  made.set(key, mesh);
  return mesh;
}

/** The triangles of a mesh asset by its source and shape; undefined for a source that is not a mesh. */
export const meshOfSource = (source: string, shape?: Shape, files?: Files): MeshData | undefined => madeOf(source, shape, files)?.data;

/** The same as the viewport needs it. */
export const shapeOfSource = (source: string, shape?: Shape, files?: Files): MeshShape | undefined => madeOf(source, shape, files)?.shape;

/** The meshes of a project by asset id. An asset that is not a mesh, or whose source this build does not know, has no shape. */
export function meshLookup(project: RObject, files?: Files): MeshLookup {
  const assets = new Map(assetsOf(project, 'mesh').map((a) => [a.id, a]));
  return (id) => {
    const asset = assets.get(id);
    return asset && shapeOfSource(asset.source, asset.shape, files);
  };
}
