/**
 * Simple shapes for low-poly things: a cube, a ball, a cylinder, a cone and a capsule, made from a few numbers in the project file instead of a list of
 * triangles. The middle of a shape is at the origin, it stands upright along y, and it fills the box that its size says (before it is tapered).
 */
import { MESH_VERTEX_STRIDE, type MeshData } from '@retro32/renderer/resources';

export const SHAPE_KINDS = ['cube', 'sphere', 'cylinder', 'cone', 'capsule'] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** How a mesh asset is shaped (`shape` in the project file); everything that is left out is as usual. */
export interface Shape {
  /** Width, height and depth, in metres. */
  size?: readonly [number, number, number];
  /** Corners around a round shape. */
  segments?: number;
  /** Width and depth of the top, as a part of the bottom. A cone has [0, 0] unless it says something else. */
  taper?: readonly [number, number];
  /** Shades a round shape as if it had no corners. */
  smooth?: boolean;
  /** The colour of the top and that of the bottom, or one for all. */
  colors?: readonly string[];
}

export const DEFAULT_SEGMENTS = 8;

type V3 = readonly [number, number, number];

interface Corner {
  p: V3;
  uv: readonly [number, number];
  /** The normal of its own, when the shape is smooth here. */
  n?: V3;
}

const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lengthOf = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => {
  const l = lengthOf(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};

/** The four bytes of a colour such as "#ff8000" or "#ff800080", red first. */
function bytesOf(color: string): [number, number, number, number] {
  const n = (at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  return [n(1), n(3), n(5), color.length > 7 ? n(7) : 255];
}

/** Collects flat faces with three or four corners (counter-clockwise from outside) and packs them for the renderer. */
class Faces {
  private readonly corners: Required<Corner>[] = [];
  private readonly indices: number[] = [];

  /** A face without a surface is left out; one of whose corners two are the same is a triangle. */
  add(face: readonly Corner[]): void {
    const corners = face.filter((c, i) => lengthOf(sub(c.p, (face[(i + 1) % face.length] as Corner).p)) > 1e-9);
    if (corners.length < 3) return;
    const flat = normalOf(corners);
    if (lengthOf(flat) < 1e-12) return;
    const base = this.corners.length;
    for (const c of corners) this.corners.push({ p: c.p, uv: c.uv, n: c.n ?? unit(flat) });
    for (let i = 2; i < corners.length; i++) this.indices.push(base, base + i - 1, base + i);
  }

  pack(height: number, colors: readonly string[] = []): MeshData {
    const top = bytesOf(colors[0] ?? '#ffffff');
    const bottom = colors[1] === undefined ? top : bytesOf(colors[1]);
    const words = MESH_VERTEX_STRIDE / 4;
    const buffer = new ArrayBuffer(this.corners.length * MESH_VERTEX_STRIDE);
    const floats = new Float32Array(buffer);
    const bytes = new Uint8Array(buffer);
    this.corners.forEach(({ p, n, uv }, i) => {
      floats.set([...p, ...n, ...uv], i * words);
      const k = Math.min(Math.max(p[1] / height + 0.5, 0), 1);
      for (let c = 0; c < 4; c++) bytes[i * MESH_VERTEX_STRIDE + 32 + c] = Math.round(mix(bottom[c] as number, top[c] as number, k));
    });
    return { vertices: floats, indices: new Uint16Array(this.indices) };
  }
}

/** Points straight away from a face with three or four corners, and is as long as twice its surface. */
function normalOf([a, b, c, d]: readonly Corner[]): V3 {
  if (!a || !b || !c) return [0, 0, 0];
  return d ? cross(sub(c.p, a.p), sub(d.p, b.p)) : cross(sub(b.p, a.p), sub(c.p, a.p));
}

/** A shape's mesh. */
export function shapeMesh(kind: ShapeKind, shape: Shape = {}): MeshData {
  const { size = [1, 1, 1], segments = DEFAULT_SEGMENTS, smooth = false, colors } = shape;
  const taper = shape.taper ?? (kind === 'cone' ? [0, 0] : [1, 1]);
  const [, height] = size;
  /** Puts a point of the unit box (its middle at the origin) where it belongs in the shape. */
  const place = (x: number, y: number, z: number): V3 => {
    const k = y + 0.5;
    return [x * size[0] * mix(1, taper[0], k), y * height, z * size[2] * mix(1, taper[1], k)];
  };
  const faces = new Faces();
  if (kind === 'cube') box(faces, place);
  else round(faces, place, profile(kind, size, segments), segments, smooth);
  return faces.pack(height, colors);
}

type Place = (x: number, y: number, z: number) => V3;

/** The six sides of a box, each with the whole picture on it, seen upright. */
function box(faces: Faces, place: Place): void {
  const sides: readonly (readonly [n: V3, right: V3, up: V3])[] = [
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
  for (const [n, right, up] of sides) {
    const corner = (u: number, v: number): Corner => {
      const [x, y, z] = [0, 1, 2].map((i) => ((n[i] as number) + (right[i] as number) * u + (up[i] as number) * v) / 2) as unknown as V3;
      return { p: place(x, y, z), uv: [(u + 1) / 2, (1 - v) / 2] };
    };
    faces.add([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
  }
}

/** A ring of corners at a height, with a width: both as parts of the unit box. A ring without a width is a point. */
interface Ring {
  y: number;
  width: number;
  /** At this ring there is an edge that also a smooth shape has: the rim of a cylinder. */
  edge?: boolean;
}

/** The rings of a round shape from its bottom to its top. */
function profile(kind: Exclude<ShapeKind, 'cube'>, [width, height, depth]: readonly [number, number, number], segments: number): Ring[] {
  if (kind === 'cylinder' || kind === 'cone')
    return [
      { y: -0.5, width: 0 },
      { y: -0.5, width: 1, edge: true },
      { y: 0.5, width: 1, edge: true },
      { y: 0.5, width: 0 },
    ];
  // As many steps from a pole to the middle as make the faces about square.
  const steps = Math.max(1, Math.round(segments / 4));
  // A capsule is a ball that is cut in the middle, with a cylinder in between; one that is not high enough for that is an egg.
  const end = kind === 'sphere' ? 0.5 : Math.min(Math.min(width, depth) / 2 / height, 0.5);
  const rings: Ring[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * (Math.PI / 2);
    rings.push({ y: -0.5 + end * (i === steps ? 1 : 1 - Math.cos(angle)), width: i === 0 ? 0 : Math.sin(angle) });
  }
  const upper = rings.map(({ y, width: w }) => ({ y: -y, width: w })).reverse();
  return [...rings, ...(end < 0.5 ? upper : upper.slice(1))];
}

/** The corners of a ring around the unit box, starting left of the front (-z), so that a flat side looks forward; the first one comes again at the end. */
function around(segments: number): (readonly [number, number])[] {
  const raw = Array.from({ length: segments }, (_, i) => {
    const angle = ((i - 0.5) / segments) * Math.PI * 2;
    return [Math.sin(angle), -Math.cos(angle)] as const;
  });
  // The ring touches all four sides of its box, however few corners it has.
  const fit = (axis: 0 | 1) => {
    const values = raw.map((p) => p[axis]);
    const [lo, hi] = [Math.min(...values), Math.max(...values)];
    return (v: number) => (v - lo) / (hi - lo) - 0.5;
  };
  const [x, z] = [fit(0), fit(1)];
  const ring = raw.map((p) => [x(p[0]), z(p[1])] as const);
  return [...ring, ring[0] as readonly [number, number]];
}

function round(faces: Faces, place: Place, rings: readonly Ring[], segments: number, smooth: boolean): void {
  const ring = around(segments);
  const points = rings.map(({ y, width }) => ring.map(([x, z]) => place(x * width, y, z * width)));
  const isLid = (j: number) => (rings[j] as Ring).y === (rings[j + 1] as Ring).y;
  // A picture goes once around the outside, from the top to the bottom. The lids have the whole picture each.
  const steps = points.slice(1).map((r, j) => (isLid(j) ? 0 : lengthOf(sub(r[0] as V3, (points[j] as V3[])[0] as V3))));
  const whole = steps.reduce((a, b) => a + b, 0);
  const v = points.map((_, j) => 1 - steps.slice(0, j).reduce((a, b) => a + b, 0) / whole);
  /** The face between two rings and two corners: counter-clockwise seen from outside. */
  const face = (j: number, i: number): Corner[] => {
    const at = (a: number, b: number): Corner => {
      const p = (points[a] as V3[])[b] as V3;
      const [x, z] = ring[b] as readonly [number, number];
      const { width } = rings[a] as Ring;
      return { p, uv: isLid(j) ? [0.5 + x * width, 0.5 + z * width * (j === 0 ? -1 : 1)] : [1 - b / segments, v[a] as number] };
    };
    return [at(j, i + 1), at(j, i), at(j + 1, i), at(j + 1, i + 1)];
  };
  const bands = rings.length - 1;
  const normals = Array.from({ length: bands }, (_, j) => Array.from({ length: segments }, (_, i) => normalOf(face(j, i))));
  /** The normal of a corner as the bands on its side of an edge have it together. */
  const shared = (a: number, b: number, j: number): V3 => {
    const across = (rings[a] as Ring).edge ? [j] : [a - 1, a].filter((x) => x >= 0 && x < bands);
    const sum: [number, number, number] = [0, 0, 0];
    const pole = (rings[a] as Ring).width === 0;
    for (const band of across)
      for (const side of pole ? ring.slice(1).keys() : [(b + segments - 1) % segments, b % segments]) {
        const n = (normals[band] as V3[])[side] as V3;
        for (let k = 0; k < 3; k++) sum[k] = (sum[k] as number) + (n[k] as number);
      }
    return unit(sum);
  };
  for (let j = 0; j < bands; j++)
    for (let i = 0; i < segments; i++) {
      const corners = face(j, i);
      if (smooth)
        for (const [n, [a, b]] of [
          [j, i + 1],
          [j, i],
          [j + 1, i],
          [j + 1, i + 1],
        ].entries())
          (corners[n] as Corner).n = shared(a as number, b as number, j);
      faces.add(corners);
    }
}

export interface Bounds {
  /** The lowest corner and the highest one. */
  min: [number, number, number];
  max: [number, number, number];
}

/** The box around the corners of a mesh, each of them moved to where `to` puts it, and around the box `also`. */
export function meshBounds(mesh: MeshData, to: (p: V3) => V3 = (p) => p, also?: Bounds): Bounds {
  const words = MESH_VERTEX_STRIDE / 4;
  const min: Bounds['min'] = also ? [...also.min] : [Infinity, Infinity, Infinity];
  const max: Bounds['max'] = also ? [...also.max] : [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.vertices.length; i += words) {
    const p = to([mesh.vertices[i] as number, mesh.vertices[i + 1] as number, mesh.vertices[i + 2] as number]);
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], p[axis]);
      max[axis] = Math.max(max[axis], p[axis]);
    }
  }
  return { min, max };
}
