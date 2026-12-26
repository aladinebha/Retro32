/**
 * Bends a mesh with its bones, as the graphics card does it (`scene3d.vert`, `scene3d.wgsl`): for whoever has to know where it is without drawing it, to
 * click on it or to say how large it is.
 */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';
import { type Quat, turnPoint } from './turn.ts';

/** Where a bone is in the world. */
export interface BonePlace {
  position: readonly [number, number, number];
  rotation: Quat;
  scale: readonly [number, number, number];
}

const WORDS = MESH_VERTEX_STRIDE / 4;

/** Where the corners of a mesh are when its bones are at these places: three numbers for each, in the world. */
export function bentCorners({ vertices, skin }: MeshData, bones: readonly BonePlace[]): Float32Array {
  const count = Math.floor(vertices.length / WORDS);
  const out = new Float32Array(count * 3);
  if (!skin) throw new Error('this mesh does not bend');
  // Each bone times its rest, as three rows of four.
  const rows = bones.map(({ position, rotation, scale }, b) => {
    const columns = [0, 1, 2].map((k) => turnPoint(rotation, [0, 1, 2].map((i) => (i === k ? (scale[k] as number) : 0)) as [number, number, number]));
    const at = (row: number, column: number): number => {
      const rest = (k: number): number => skin.rest[b * 16 + column * 4 + k] as number;
      return [0, 1, 2].reduce((sum, k) => sum + ((columns[k] as number[])[row] as number) * rest(k), column === 3 ? (position[row] as number) : 0);
    };
    return [0, 1, 2].flatMap((row) => [0, 1, 2, 3].map((column) => at(row, column)));
  });
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [vertices[i * WORDS] as number, vertices[i * WORDS + 1] as number, vertices[i * WORDS + 2] as number];
    for (let k = 0; k < 4; k++) {
      const weight = (skin.bends[i * 8 + 4 + k] as number) / 255;
      const m = rows[skin.bends[i * 8 + k] as number];
      if (weight === 0 || !m) continue;
      for (let row = 0; row < 3; row++) {
        const [a, b, c, d] = [m[row * 4] as number, m[row * 4 + 1] as number, m[row * 4 + 2] as number, m[row * 4 + 3] as number];
        out[i * 3 + row] = (out[i * 3 + row] as number) + weight * (a * x + b * y + c * z + d);
      }
    }
  }
  return out;
}
