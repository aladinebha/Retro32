/**
 * Procedural meshes for the sample games, in the renderer's interleaved mesh
 * format (see `MeshData`). Front faces are counter-clockwise: for a triangle
 * (a, b, c) the outward normal is (b - a) x (c - a). Faces are flat-shaded
 * (each triangle has its own vertices) for the low-poly look.
 */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';

type V3 = readonly [number, number, number];
type UV = readonly [number, number];

const WHITE = 0xffffffff;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface Triangle {
  p: readonly [V3, V3, V3];
  uv?: readonly [UV, UV, UV];
}

/** Normal of a triangle as wound: (b - a) x (c - a), normalised. */
export function faceNormal(a: V3, b: V3, c: V3): V3 {
  return normalize(cross(sub(b, a), sub(c, a)));
}

function packTriangles(tris: readonly Triangle[]): MeshData {
  const words = MESH_VERTEX_STRIDE / 4;
  const buf = new ArrayBuffer(tris.length * 3 * MESH_VERTEX_STRIDE);
  const f = new Float32Array(buf);
  const u = new Uint32Array(buf);
  tris.forEach((t, i) => {
    const n = faceNormal(t.p[0], t.p[1], t.p[2]);
    for (let k = 0; k < 3; k++) {
      const o = (i * 3 + k) * words;
      const p = t.p[k]!;
      const uv = t.uv?.[k] ?? [0, 0];
      f.set([p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1]], o);
      u[o + 8] = WHITE;
    }
  });
  const indices = new Uint16Array(tris.length * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return { vertices: f, indices };
}

/** Octahedron gem: apexes at y = +-1, four equator points at radius 0.6. */
export function gemMesh(): MeshData {
  const top: V3 = [0, 1, 0];
  const bottom: V3 = [0, -1, 0];
  const ring: V3[] = [0, 1, 2, 3].map((i) => [0.6 * Math.cos((i * Math.PI) / 2), 0, 0.6 * Math.sin((i * Math.PI) / 2)]);
  const tris: Triangle[] = [];
  for (let i = 0; i < 4; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % 4]!;
    for (const apex of [top, bottom]) {
      // Wind each face so its normal points away from the centre.
      let tri: [V3, V3, V3] = [apex, a, b];
      const centroid: V3 = [(apex[0] + a[0] + b[0]) / 3, (apex[1] + a[1] + b[1]) / 3, (apex[2] + a[2] + b[2]) / 3];
      if (dot(faceNormal(...tri), centroid) < 0) tri = [apex, b, a];
      tris.push({ p: tri });
    }
  }
  return packTriangles(tris);
}

/** Flat disc of radius 0.5 on XZ facing +Y (a blob shadow), `segments` slices. */
export function discMesh(segments = 16): MeshData {
  const centre: V3 = [0, 0, 0];
  const at = (i: number): V3 => {
    const t = (i / segments) * Math.PI * 2;
    return [0.5 * Math.cos(t), 0, 0.5 * Math.sin(t)];
  };
  const uvOf = (p: V3): UV => [0.5 + p[0], 0.5 + p[2]];
  const tris: Triangle[] = [];
  for (let i = 0; i < segments; i++) {
    // (centre, next, current) winds counter-clockwise seen from above (+Y).
    const p: [V3, V3, V3] = [centre, at(i + 1), at(i)];
    tris.push({ p, uv: [uvOf(p[0]), uvOf(p[1]), uvOf(p[2])] });
  }
  return packTriangles(tris);
}
