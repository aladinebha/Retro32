/** Rigid parts of a figure as meshes that go with one bone each: other programs show a skeleton only for meshes that hang on its bones. */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import { inverseOf, matrixOf, type Place, turned } from './space.ts';

const WORDS = MESH_VERTEX_STRIDE / 4;

/** What takes the bones back to where the figure begins, one matrix after the other, for a mesh that is made around them as they stand. */
export const restsOf = (bones: readonly Place[]): Float32Array<ArrayBuffer> => new Float32Array(bones.flatMap((b) => inverseOf(matrixOf(b))));

/** A mesh that stands at `place` in the figure, as one that all goes with the bone number `bone`. */
export function onBone({ vertices, indices }: MeshData, { position, rotation, scale }: Place, bone: number, rest: Float32Array<ArrayBuffer>): MeshData {
  const out = vertices.slice();
  const count = vertices.length / WORDS;
  const bends = new Uint8Array(count * 8);
  for (let v = 0; v < count; v++) {
    const at = v * WORDS;
    const three = (from: number): number[] => [0, 1, 2].map((k) => vertices[at + from + k] as number);
    const p = turned(
      rotation,
      three(0).map((n, k) => n * (scale[k] as number)),
    );
    const n = turned(
      rotation,
      three(3).map((x, k) => x / (scale[k] || 1)),
    );
    const long = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) {
      out[at + k] = (p[k] as number) + (position[k] as number);
      out[at + 3 + k] = (n[k] as number) / long;
    }
    bends[v * 8] = bone;
    bends[v * 8 + 4] = 255;
  }
  // In the mirror the corners of a triangle go round the other way.
  const order = indices.slice();
  if ((scale[0] as number) * (scale[1] as number) * (scale[2] as number) < 0)
    for (let i = 0; i + 2 < order.length; i += 3) [order[i + 1], order[i + 2]] = [order[i + 2] as number, order[i + 1] as number];
  return { vertices: out, indices: order, skin: { bends, rest } };
}
