/** Procedural low-poly meshes in the renderer's interleaved mesh format. */
import { MESH_VERTEX_STRIDE, type MeshData } from '../shared/resources.ts';

const WHITE = 0xffffffff;
const WORDS = MESH_VERTEX_STRIDE / 4;

interface Vertex {
  p: readonly number[];
  n: readonly number[];
  uv: readonly number[];
  color: number;
}

function pack(verts: Vertex[], indices: number[]): MeshData {
  const buf = new ArrayBuffer(verts.length * MESH_VERTEX_STRIDE);
  const f = new Float32Array(buf);
  const u = new Uint32Array(buf);
  verts.forEach((v, k) => {
    const o = k * WORDS;
    f.set([v.p[0]!, v.p[1]!, v.p[2]!, v.n[0]!, v.n[1]!, v.n[2]!, v.uv[0]!, v.uv[1]!], o);
    u[o + 8] = v.color >>> 0;
  });
  return { vertices: f, indices: verts.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices) };
}

/** Unit cube centred on the origin with CCW front faces and per-face UVs. */
export function cube(faceColors: readonly number[] = []): MeshData {
  const faces: [number[], number[], number[]][] = [
    [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, -1],
      [-1, 0, 0],
      [0, 1, 0],
    ],
    [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    [
      [-1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
    ],
    [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, -1],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
  ];
  const verts: Vertex[] = [];
  const indices: number[] = [];
  faces.forEach(([n, u, w], face) => {
    const color = faceColors[face] ?? WHITE;
    const corner = (su: number, sv: number) => [0, 1, 2].map((k) => (n[k]! + u[k]! * su + w[k]! * sv) * 0.5);
    const base = verts.length;
    verts.push(
      { p: corner(-1, -1), n, uv: [0, 1], color },
      { p: corner(1, -1), n, uv: [1, 1], color },
      { p: corner(1, 1), n, uv: [1, 0], color },
      { p: corner(-1, 1), n, uv: [0, 0], color },
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return pack(verts, indices);
}

/** Plane on XZ spanning [-0.5, 0.5], facing +Y, `segments` quads per side, UVs repeating `repeat` times. */
export function plane(segments = 8, repeat = 8): MeshData {
  const verts: Vertex[] = [];
  const indices: number[] = [];
  const row = segments + 1;
  for (let z = 0; z <= segments; z++) {
    for (let x = 0; x <= segments; x++) {
      verts.push({ p: [x / segments - 0.5, 0, z / segments - 0.5], n: [0, 1, 0], uv: [(x / segments) * repeat, (z / segments) * repeat], color: WHITE });
    }
  }
  for (let z = 0; z < segments; z++) {
    for (let x = 0; x < segments; x++) {
      const a = z * row + x;
      indices.push(a, a + row, a + row + 1, a, a + row + 1, a + 1);
    }
  }
  return pack(verts, indices);
}
